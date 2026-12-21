"""Coverage studies, rendering and path profiles."""
import io
import math
import time
import uuid
import zipfile
from collections import OrderedDict
from xml.sax.saxutils import escape

import numpy as np
from PIL import Image

from . import engine, terrain

C_LIGHT = 299792458.0
K_FACTOR = 4.0 / 3.0
R_EARTH = 6371008.8

# Low -> high signal. Interpolated across [min_dbm, max_dbm], quantised into bands.
RAMP = [(0.00, (40, 60, 220)), (0.20, (0, 160, 255)), (0.40, (0, 200, 120)),
        (0.60, (150, 220, 0)), (0.78, (255, 210, 0)), (0.90, (255, 120, 0)), (1.00, (230, 20, 20))]
OVERLAP = [(70, 120, 255), (0, 200, 120), (255, 210, 0), (255, 120, 0), (230, 20, 20), (180, 0, 200)]


def dbm_to_w(dbm):
    return 10 ** (dbm / 10) / 1000


def w_to_dbm(w):
    return 10 * math.log10(max(w, 1e-12) * 1000)


def dbm_to_uv(dbm):  # across 50 ohms
    return math.sqrt(dbm_to_w(dbm) * 50) * 1e6


def s_units(dbm):
    """IARU R.1 S-meter above 30 MHz: S9 = -93 dBm, 6 dB per unit."""
    if dbm >= -93:
        return f"S9+{round(dbm + 93)}" if dbm > -92.5 else "S9"
    s = 9 + (dbm + 93) / 6
    return "S0" if s < 0.5 else f"S{round(s)}"


def _hex(c):
    c = (c or "#3366ff").lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) if len(c) == 6 else (51, 102, 255)


def ramp_color(t):
    t = min(max(t, 0.0), 1.0)
    for (t0, c0), (t1, c1) in zip(RAMP, RAMP[1:]):
        if t <= t1:
            f = (t - t0) / (t1 - t0)
            return tuple(int(round(a + (b - a) * f)) for a, b in zip(c0, c1))
    return RAMP[-1][1]


def site_itm(site, model):
    m = dict(model)
    if site.get("freq_mhz"):
        m["freq_mhz"] = site["freq_mhz"]
    return engine.itm_params(m)


def site_eirp(site):
    p_dbm = w_to_dbm(float(site.get("power_w", 50)))
    return p_dbm + float(site.get("gain_dbi", 0)) - float(site.get("loss_db", 0))


# ---------------------------------------------------------------- studies

class Study:
    def __init__(self, sites, model, rx, lat_rows, lon_cols, bounds, signal, elapsed, dem_zoom, res_m):
        self.id = uuid.uuid4().hex[:12]
        self.sites, self.model, self.rx = sites, model, rx
        self.lat_rows, self.lon_cols, self.bounds = lat_rows, lon_cols, bounds
        self.signal = signal                      # (nsites, h, w) float32 dBm, NaN outside radius
        with np.errstate(invalid="ignore"):
            filled = np.where(np.isnan(signal), -np.inf, signal)
            self.best = filled.max(axis=0)        # -inf where nothing reaches
            self.best_idx = filled.argmax(axis=0)
            self.count = (filled >= rx["threshold_dbm"]).sum(axis=0)
        self.elapsed, self.dem_zoom, self.res_m = elapsed, dem_zoom, res_m
        self.created = time.time()

    def summary(self):
        thr = self.rx["threshold_dbm"]
        lat_mid = (self.bounds[0][0] + self.bounds[1][0]) / 2
        cell_km2 = (self.res_m / 1000) ** 2
        covered = self.best >= thr
        per_site = []
        for i, s in enumerate(self.sites):
            sig = self.signal[i]
            with np.errstate(invalid="ignore"):
                n = int(np.count_nonzero(sig >= thr))
                served = int(np.count_nonzero(covered & (self.best_idx == i)))
            per_site.append({"id": s.get("id"), "name": s.get("name"), "area_km2": round(n * cell_km2, 1),
                             "best_server_km2": round(served * cell_km2, 1)})
        return {"id": self.id, "bounds": self.bounds, "width": len(self.lon_cols), "height": len(self.lat_rows),
                "resolution_m": round(self.res_m, 1), "dem_zoom": self.dem_zoom, "elapsed_s": round(self.elapsed, 2),
                "covered_km2": round(int(np.count_nonzero(covered)) * cell_km2, 1), "sites": per_site,
                "lat_mid": lat_mid}

    def value_at(self, lat, lon):
        (s, w), (n, e) = self.bounds
        if not (s <= lat <= n and w <= lon <= e):
            return None
        c = int(np.clip(np.searchsorted(self.lon_cols, lon), 0, len(self.lon_cols) - 1))
        r = int(np.clip(np.searchsorted(-self.lat_rows, -lat), 0, len(self.lat_rows) - 1))
        out = []
        for i, site in enumerate(self.sites):
            v = float(self.signal[i, r, c])
            if not math.isnan(v):
                out.append({"name": site.get("name"), "dbm": round(v, 1), "s": s_units(v),
                            "uv": round(dbm_to_uv(v), 3)})
        out.sort(key=lambda x: -x["dbm"])
        return out

    def render(self, mode="signal", min_dbm=None, max_dbm=None, step_db=6):
        thr = self.rx["threshold_dbm"]
        lo = thr if min_dbm is None else min_dbm
        hi = lo + 50 if max_dbm is None else max_dbm
        h, w = self.best.shape
        rgba = np.zeros((h, w, 4), dtype=np.uint8)
        mask = self.best >= lo
        legend = []
        if mode == "best":
            for i, s in enumerate(self.sites):
                m = mask & (self.best_idx == i)
                rgba[m, :3] = _hex(s.get("color"))
                rgba[m, 3] = 255
                legend.append({"label": s.get("name", f"site {i + 1}"), "color": s.get("color", "#3366ff")})
        elif mode == "overlap":
            cnt = np.where(mask, (self.signal >= lo).sum(axis=0), 0) if lo != thr else np.where(mask, self.count, 0)
            for k in range(1, max(int(cnt.max()), 1) + 1):
                m = cnt == k
                col = OVERLAP[min(k, len(OVERLAP)) - 1]
                rgba[m, :3] = col
                rgba[m, 3] = 255
                legend.append({"label": f"{k} site{'s' if k > 1 else ''}", "color": "#%02x%02x%02x" % col})
        else:
            step = max(float(step_db), 1.0)
            nb = max(1, int(math.ceil((hi - lo) / step)))
            band = np.clip(np.floor((np.where(mask, self.best, lo) - lo) / step), 0, nb - 1).astype(int)
            lut = np.array([ramp_color(k / max(nb - 1, 1)) for k in range(nb)], dtype=np.uint8)
            rgba[..., :3] = lut[band]
            rgba[..., 3] = np.where(mask, 255, 0)
            for k in range(nb - 1, -1, -1):
                a = lo + k * step
                lab = f"≥ {a:.0f} dBm" if k == nb - 1 else f"{a:.0f} … {a + step:.0f}"
                legend.append({"label": lab, "sub": s_units(a), "color": "#%02x%02x%02x" % tuple(lut[k])})
        buf = io.BytesIO()
        Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=False, compress_level=6)
        return buf.getvalue(), legend

    def kmz(self, mode="signal", min_dbm=None, max_dbm=None, step_db=6):
        """Google Earth needs an equirectangular overlay: resample rows from mercator."""
        png, legend = self.render(mode, min_dbm, max_dbm, step_db)
        img = np.asarray(Image.open(io.BytesIO(png)))
        (s, w), (n, e) = self.bounds
        h = img.shape[0]
        lat_lin = np.linspace(n, s, h, endpoint=False) - (n - s) / h / 2
        src = np.clip(np.searchsorted(-self.lat_rows, -lat_lin), 0, h - 1)
        eq = img[src]
        ob = io.BytesIO()
        Image.fromarray(eq, "RGBA").save(ob, "PNG")
        pins = "".join(
            f"<Placemark><name>{escape(str(st.get('name', '')))}</name>"
            f"<description>{escape(_site_desc(st))}</description>"
            f"<Point><coordinates>{st['lon']},{st['lat']},0</coordinates></Point></Placemark>"
            for st in self.sites)
        leg = "".join(f"<li><span style='background:{escape(l['color'])}'>&#160;&#160;&#160;</span> "
                      f"{escape(l['label'])}</li>" for l in legend)
        kml = f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<name>PropMap study {self.id}</name>
<description><![CDATA[<ul>{leg}</ul>]]></description>
<GroundOverlay><name>Coverage ({escape(mode)})</name><color>b3ffffff</color>
<Icon><href>coverage.png</href></Icon>
<LatLonBox><north>{n}</north><south>{s}</south><east>{e}</east><west>{w}</west></LatLonBox>
</GroundOverlay>
<Folder><name>Sites</name>{pins}</Folder>
</Document></kml>"""
        zb = io.BytesIO()
        with zipfile.ZipFile(zb, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("doc.kml", kml)
            z.writestr("coverage.png", ob.getvalue())
        return zb.getvalue()


def _site_desc(s):
    h = float(s.get("height_m") or 0)
    return (f"{s.get('power_w', '')} W, {s.get('gain_dbi', 0)} dBi, {h * 3.28084:.0f} ft ({h:.1f} m) AGL, "
            f"{s.get('freq_mhz') or ''} MHz")


_studies: "OrderedDict[str, Study]" = OrderedDict()
MAX_STUDIES = 24


def get_study(sid):
    return _studies.get(sid)


def run_study(sites, model, rx, radius_km, resolution_m=None, max_cells=1_500_000):
    if not sites:
        raise ValueError("no sites enabled")
    for s in sites:
        f = float(s.get("freq_mhz") or model["freq_mhz"])
        if not 20 <= f <= 20000:
            raise ValueError(f"{s.get('name', 'site')}: {f:g} MHz is outside the 20 MHz … 20 GHz Longley-Rice range")
    t0 = time.time()
    radius_m = float(radius_km) * 1000
    boxes = [terrain.bbox_around(s["lat"], s["lon"], radius_m) for s in sites]
    south, west = min(b[0] for b in boxes), min(b[1] for b in boxes)
    north, east = max(b[2] for b in boxes), max(b[3] for b in boxes)
    lat_mid = (south + north) / 2
    zoom = terrain.zoom_for_radius(radius_km if len(sites) == 1 else
                                   max(radius_km, terrain_span_km(south, west, north, east) / 2))
    mos = terrain.mosaic(south, west, north, east, zoom)
    dem_res = mos.resolution_m(lat_mid)

    # Output grid: evenly spaced in mercator so it drops straight onto a Leaflet ImageOverlay.
    x0, y0 = terrain.lonlat_to_px(west, north, zoom)
    x1, y1 = terrain.lonlat_to_px(east, south, zoom)
    span_px = max(x1 - x0, y1 - y0)
    stride = (resolution_m / dem_res) if resolution_m else max(1.0, span_px / 1000)
    stride = max(stride, math.sqrt((x1 - x0) * (y1 - y0) / max_cells), 0.5)
    ncols, nrows = max(2, int(math.ceil((x1 - x0) / stride))), max(2, int(math.ceil((y1 - y0) / stride)))
    xs = x0 + (np.arange(ncols) + 0.5) * stride
    ys = y0 + (np.arange(nrows) + 0.5) * stride
    lon_cols = np.array([terrain.px_to_lonlat(x, 0, zoom)[0] for x in xs])
    lat_rows = np.array([terrain.px_to_lonlat(0, y, zoom)[1] for y in ys])
    w_lon, n_lat = terrain.px_to_lonlat(x0, y0, zoom)
    e_lon, s_lat = terrain.px_to_lonlat(x0 + ncols * stride, y0 + nrows * stride, zoom)
    res_m = stride * dem_res

    rxp = engine.RxParams(float(rx["height_m"]), float(rx.get("gain_dbi", 0)) - float(rx.get("loss_db", 0)))
    step_m = max(dem_res, 10.0)
    layers = []
    for s in sites:
        tx = engine.TxSite(float(s["lat"]), float(s["lon"]), float(s["height_m"]), site_eirp(s),
                           float(s.get("az") or 0), float(s.get("bw") or 0), float(s.get("fb") or 25))
        layers.append(engine.coverage(mos, site_itm(s, model), tx, rxp, lat_rows, lon_cols,
                                      float(s.get("radius_km") or radius_km) * 1000, step_m, 600))
    st = Study(sites, model, rx, lat_rows, lon_cols, [[s_lat, w_lon], [n_lat, e_lon]],
               np.stack(layers), time.time() - t0, zoom, res_m)
    _studies[st.id] = st
    while len(_studies) > MAX_STUDIES:
        _studies.popitem(last=False)
    return st


def terrain_span_km(s, w, n, e):
    return max(engine.distance(s, w, n, w), engine.distance(s, w, s, e)) / 1000


# ---------------------------------------------------------------- path profile

def path_profile(a, b, model, rx_default):
    """Terrain profile + link budget between two endpoints (site dicts or bare points)."""
    d = engine.distance(a["lat"], a["lon"], b["lat"], b["lon"])
    if d < 10:
        raise ValueError("endpoints are too close together")
    zoom = 13 if d < 40000 else 12 if d < 150000 else 11
    pad = max(d * 0.02, 500)
    s, w, n, e = (min(a["lat"], b["lat"]), min(a["lon"], b["lon"]), max(a["lat"], b["lat"]), max(a["lon"], b["lon"]))
    bs = terrain.bbox_around(s, w, pad)
    bn = terrain.bbox_around(n, e, pad)
    mos = terrain.mosaic(bs[0], bs[1], bn[2], bn[3], zoom)
    res = mos.resolution_m((s + n) / 2)
    npts = int(min(max(d / res, 50), 2000)) + 1
    elev = engine.profile(mos, a["lat"], a["lon"], b["lat"], b["lon"], npts)
    dist = np.linspace(0, d, npts)

    ha = float(a.get("height_m", rx_default["height_m"]))
    hb = float(b.get("height_m", rx_default["height_m"]))
    freq = float(a.get("freq_mhz") or b.get("freq_mhz") or model["freq_mhz"])
    if not 20 <= freq <= 20000:
        raise ValueError(f"{freq:g} MHz is outside the 20 MHz … 20 GHz Longley-Rice range")
    params = site_itm({"freq_mhz": freq}, model)
    itm = engine.p2p(params, ha, hb, elev, d)

    # Geometry for display: terrain raised by the k=4/3 earth bulge, straight LOS ray.
    bulge = dist * (d - dist) / (2 * K_FACTOR * R_EARTH)
    terr = elev + bulge
    za, zb = elev[0] + ha, elev[-1] + hb
    los = za + (zb - za) * dist / d
    lam = C_LIGHT / (freq * 1e6)
    f1 = np.sqrt(lam * dist * (d - dist) / d)
    clear = los - terr
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = np.where(f1 > 0, clear / f1, np.inf)
    inner = slice(1, npts - 1)
    worst_i = int(np.argmin(ratio[inner])) + 1
    obstructed = bool((clear[inner] < 0).any())

    def budget(tx, rxs):
        if tx.get("power_w") in (None, ""):
            return None
        dbm = site_eirp(tx) - itm["loss_db"] + float(rxs.get("gain_dbi", rx_default.get("gain_dbi", 0))) \
            - float(rxs.get("loss_db", rx_default.get("loss_db", 0)))
        thr = float(rxs.get("threshold_dbm", rx_default["threshold_dbm"]))
        return {"dbm": round(dbm, 1), "s": s_units(dbm), "uv": round(dbm_to_uv(dbm), 3),
                "margin_db": round(dbm - thr, 1)}

    step = max(1, npts // 800)  # keep the JSON light
    idx = np.unique(np.r_[np.arange(0, npts, step), npts - 1])
    return {
        "distance_km": round(d / 1000, 3),
        "az_ab": round(engine.bearing(a["lat"], a["lon"], b["lat"], b["lon"]), 1),
        "az_ba": round(engine.bearing(b["lat"], b["lon"], a["lat"], a["lon"]), 1),
        "elev_angle_ab": round(math.degrees(math.atan2(zb - za - d * d / (2 * K_FACTOR * R_EARTH), d)), 2),
        "freq_mhz": freq, "ha": ha, "hb": hb,
        "ground_a": round(float(elev[0]), 1), "ground_b": round(float(elev[-1]), 1),
        "loss_db": round(itm["loss_db"], 1), "fspl_db": round(itm["fspl_db"], 1),
        "excess_db": round(itm["loss_db"] - itm["fspl_db"], 1),
        "mode": itm["mode_name"], "itm_warnings": itm["warnings"],
        "worst_fresnel": round(float(ratio[worst_i]), 2) if math.isfinite(ratio[worst_i]) else None,
        "worst_at_km": round(float(dist[worst_i]) / 1000, 2),
        "obstructed": obstructed,
        "ab": budget(a, b), "ba": budget(b, a),
        "dist": dist[idx].round(1).tolist(),
        "terrain": terr[idx].round(1).tolist(),
        "elev": elev[idx].round(1).tolist(),
        "los": los[idx].round(1).tolist(),
        "f1": f1[idx].round(2).tolist(),
        "dem_m": round(res, 1),
    }
