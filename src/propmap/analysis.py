"""Link planner, study comparison and best-spot search."""
import io
import math
import time
from collections import OrderedDict

import numpy as np
from PIL import Image

from . import coverage, engine, environment as env, lmr, terrain


# ---------------------------------------------------------------- link planner

def link_matrix(sites, model, required_dbm):
    """Every location against every other: path loss and fade margin both ways."""
    if len(sites) < 2:
        raise ValueError("pick at least two locations")
    if len(sites) > 40:
        raise ValueError("at most 40 locations at a time")
    clutter = model.get("clutter") or "none"
    f = float(model["freq_mhz"])
    noise_db = env.noise_penalty_db(f, model.get("noise") or "none")
    need = float(required_dbm) + noise_db
    lats = [float(s["lat"]) for s in sites]
    lons = [float(s["lon"]) for s in sites]
    span = coverage.terrain_span_km(min(lats), min(lons), max(lats), max(lons))
    zoom = 12 if span < 120 else 11 if span < 300 else 10
    sb = terrain.bbox_around(min(lats), min(lons), 2000)
    nb = terrain.bbox_around(max(lats), max(lons), 2000)
    mos = terrain.mosaic(sb[0], sb[1], nb[2], nb[3], zoom)
    res = mos.resolution_m(sum(lats) / len(lats))
    links = []
    for i in range(len(sites)):
        for j in range(i + 1, len(sites)):
            a, b = sites[i], sites[j]
            d = engine.distance(a["lat"], a["lon"], b["lat"], b["lon"])
            if d < 30:
                continue
            fa = float(a.get("freq_mhz") or b.get("freq_mhz") or f)
            fb = float(b.get("freq_mhz") or fa)
            npts = int(min(max(d / res, 50), 1200)) + 1
            elev = engine.profile(mos, a["lat"], a["lon"], b["lat"], b["lon"], npts)
            ha, hb = float(a["height_m"]), float(b["height_m"])

            def path_loss(fq):
                p = engine.p2p(coverage.site_itm({"freq_mhz": fq}, model), env.itm_height(ha, clutter),
                               env.itm_height(hb, clutter), elev, d)
                return p, p["loss_db"] + env.clutter_loss_db(fq, ha, clutter) + env.clutter_loss_db(fq, hb, clutter)

            # each direction at the transmitter's frequency (the same path unless the two radios differ)
            p, loss = path_loss(fa)
            loss_ba = loss if abs(fb - fa) < 0.01 * fa else path_loss(fb)[1]
            # geometric line of sight with 4/3 earth
            x = np.linspace(0, d, npts)
            terr = elev + x * (d - x) / (2 * coverage.K_FACTOR * coverage.R_EARTH)
            los = (elev[0] + ha) + ((elev[-1] + hb) - (elev[0] + ha)) * x / d
            lam = coverage.C_LIGHT / (fa * 1e6)
            f1 = np.sqrt(lam * x * (d - x) / d)
            inner = slice(1, npts - 1)
            clear = (los - terr)[inner]
            ratio = float(np.min(clear / np.maximum(f1[inner], 1e-9))) if npts > 2 else 1.0
            path = "clear" if ratio >= 0.6 else "partial" if ratio >= 0 else "obstructed"

            def lvl(tx, rx, pl):
                if tx.get("power_w") in (None, ""):
                    return None
                return round(coverage.site_eirp(tx) - pl + float(rx.get("gain_dbi") or 0) - float(rx.get("loss_db") or 0), 1)

            ab, ba = lvl(a, b, loss), lvl(b, a, loss_ba)
            links.append({"a": i, "b": j, "distance_km": round(d / 1000, 2), "loss_db": round(loss, 1),
                          "fspl_db": round(p["fspl_db"], 1), "path": path, "fresnel": round(ratio, 2),
                          "ab_dbm": ab, "ba_dbm": ba,
                          "ab_margin": None if ab is None else round(ab - need, 1),
                          "ba_margin": None if ba is None else round(ba - need, 1)})
    return {"sites": [{"id": s.get("id"), "name": s.get("name")} for s in sites], "links": links,
            "need_dbm": round(need, 1), "noise_db": round(noise_db, 1)}


# ---------------------------------------------------------------- compare two studies

def view_grid(st, view):
    """(grid dBm, threshold) for a view of a study: 'signal' or 'cm:<class>:<mode>'."""
    if view == "signal":
        return st.best, float(st.rx["threshold_dbm"])
    if view.startswith("cm:"):
        _, ck, mk = (view.split(":") + ["", ""])[:3]
        c = next((x for x in st.classes if x["key"] == ck), None)
        m = next((x for x in st.modes if x["key"] == mk), None)
        if c and m:
            return st._grid(c, m), st.req(m, c)
    raise KeyError(view)


def _sample(st, grid, lat_rows, lon_cols):
    """Nearest-cell lookup of a study grid onto other rows/cols; -inf outside it."""
    (s, w), (n, e) = st.bounds
    r = np.clip(np.searchsorted(-st.lat_rows, -lat_rows), 0, len(st.lat_rows) - 1)
    c = np.clip(np.searchsorted(st.lon_cols, lon_cols), 0, len(st.lon_cols) - 1)
    out = grid[np.ix_(r, c)].astype(np.float32)
    rin = (lat_rows >= s) & (lat_rows <= n)
    cin = (lon_cols >= w) & (lon_cols <= e)
    out[~rin, :] = -np.inf
    out[:, ~cin] = -np.inf
    return out


_compares: "OrderedDict[tuple, dict]" = OrderedDict()
CMP_COLORS = {"both": (120, 180, 120), "gained": (31, 111, 235), "lost": (230, 25, 75)}


def compare(a_id, b_id, view):
    key = (a_id, b_id, view)
    if key in _compares:
        return _compares[key]
    A, B = coverage.get_study(a_id), coverage.get_study(b_id)
    if not A or not B:
        raise LookupError("one of the studies has expired; run it again")
    ga, ta = view_grid(A, view)
    gb, tb = view_grid(B, view)
    s = min(A.bounds[0][0], B.bounds[0][0]); w = min(A.bounds[0][1], B.bounds[0][1])
    n = max(A.bounds[1][0], B.bounds[1][0]); e = max(A.bounds[1][1], B.bounds[1][1])
    zoom = 12
    x0, y0 = terrain.lonlat_to_px(w, n, zoom)
    x1, y1 = terrain.lonlat_to_px(e, s, zoom)
    res = min(A.res_m, B.res_m)
    lat_mid = (s + n) / 2
    px_m = 40075016.686 * math.cos(math.radians(lat_mid)) / (256 * 2 ** zoom)
    stride = max(res / px_m, math.sqrt((x1 - x0) * (y1 - y0) / 1_500_000), 0.5)
    ncols, nrows = max(2, int(math.ceil((x1 - x0) / stride))), max(2, int(math.ceil((y1 - y0) / stride)))
    lon_cols = np.array([terrain.px_to_lonlat(x0 + (i + 0.5) * stride, 0, zoom)[0] for i in range(ncols)])
    lat_rows = np.array([terrain.px_to_lonlat(0, y0 + (j + 0.5) * stride, zoom)[1] for j in range(nrows)])
    w_lon, n_lat = terrain.px_to_lonlat(x0, y0, zoom)
    e_lon, s_lat = terrain.px_to_lonlat(x0 + ncols * stride, y0 + nrows * stride, zoom)
    ca = _sample(A, ga, lat_rows, lon_cols) >= ta
    cb = _sample(B, gb, lat_rows, lon_cols) >= tb
    rgba = np.zeros((nrows, ncols, 4), dtype=np.uint8)
    cell_km2 = (stride * px_m / 1000) ** 2
    stats = {}
    for name, m in (("both", ca & cb), ("gained", cb & ~ca), ("lost", ca & ~cb)):
        rgba[m, :3] = CMP_COLORS[name]
        rgba[m, 3] = 255
        stats[name + "_km2"] = round(int(np.count_nonzero(m)) * cell_km2, 1)
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", compress_level=6)
    out = {"png": buf.getvalue(), "bounds": [[s_lat, w_lon], [n_lat, e_lon]], **stats,
           "legend": [{"label": "Both", "color": "#%02x%02x%02x" % CMP_COLORS["both"]},
                      {"label": "Gained (only the newer study)", "color": "#%02x%02x%02x" % CMP_COLORS["gained"]},
                      {"label": "Lost (only the older study)", "color": "#%02x%02x%02x" % CMP_COLORS["lost"]}]}
    _compares[key] = out
    while len(_compares) > 12:
        _compares.popitem(last=False)
    return out


# ---------------------------------------------------------------- best spot

SPOT_SPACING_KM = 4.0     # about one candidate every 2.5 mi
SPOT_MIN_SIDE, SPOT_MAX_SIDE = 3, 10   # blocks per side: at least 3 x 3, at most 10 x 10 (100 candidates)


def _dist_km(a, b):
    """Great-circle distance between two {lat, lon} points (km)."""
    p1, p2 = math.radians(a["lat"]), math.radians(b["lat"])
    dl = math.radians(b["lon"] - a["lon"])
    return 6371.0 * math.acos(min(1.0, math.sin(p1) * math.sin(p2) + math.cos(p1) * math.cos(p2) * math.cos(dl)))


def best_spots(bounds, station, cls, mode, model, rx, radius_km, top=8):
    """Rank hilltops inside bounds by how much area a station placed there would cover.

    bounds: [[south, west], [north, east]]; station: height_m/power_w/gain_dbi/loss_db/freq_mhz;
    cls/mode: the receiving station type and mode that define "covered".
    """
    t0 = time.time()
    (s, w), (n, e) = bounds
    if n <= s or e <= w:
        raise ValueError("draw an area first")
    area_km = coverage.terrain_span_km(s, w, n, e)
    if area_km > 150:
        raise ValueError("search area is too large (keep it under about 90 mi across)")
    radius_km = float(radius_km)
    clutter = model.get("clutter") or "none"
    f = float(station.get("freq_mhz") or model["freq_mhz"])
    zoom = terrain.zoom_for_radius(radius_km + area_km / 2)
    sb = terrain.bbox_around(s, w, radius_km * 1000)
    nb = terrain.bbox_around(n, e, radius_km * 1000)
    mos = terrain.mosaic(sb[0], sb[1], nb[2], nb[3], zoom)

    # Candidates: the highest DEM point in each block of the area, with the blocks sized to about
    # SPOT_SPACING_KM, so a bigger area gets more candidates rather than coarser ones.
    h_km = (n - s) * 111.2
    w_km = (e - w) * 111.2 * math.cos(math.radians((s + n) / 2))
    ny = min(max(math.ceil(h_km / SPOT_SPACING_KM), SPOT_MIN_SIDE), SPOT_MAX_SIDE)
    nx = min(max(math.ceil(w_km / SPOT_SPACING_KM), SPOT_MIN_SIDE), SPOT_MAX_SIDE)
    cands = []
    for i in range(ny):
        for j in range(nx):
            bs, bn = s + (n - s) * i / ny, s + (n - s) * (i + 1) / ny
            bw, be = w + (e - w) * j / nx, w + (e - w) * (j + 1) / nx
            xa, ya = terrain.lonlat_to_px(bw, bn, mos.zoom)
            xb, yb = terrain.lonlat_to_px(be, bs, mos.zoom)
            c0, c1 = int(xa - mos.px0), int(math.ceil(xb - mos.px0))
            r0, r1 = int(ya - mos.py0), int(math.ceil(yb - mos.py0))
            block = mos.data[max(r0, 0):max(r1, r0 + 1), max(c0, 0):max(c1, c0 + 1)]
            if block.size == 0:
                continue
            k = int(np.argmax(block))
            rr, cc = divmod(k, block.shape[1])
            lon, lat = terrain.px_to_lonlat(mos.px0 + max(c0, 0) + cc + 0.5, mos.py0 + max(r0, 0) + rr + 0.5, mos.zoom)
            cands.append({"lat": lat, "lon": lon, "ground_m": float(block[rr, cc])})

    # Neighboring blocks often both pick the same ridge where it crosses their shared edge: keep
    # only the higher of any two candidates closer than half a block.
    min_km = 0.5 * min(h_km / ny, w_km / nx)
    kept = []
    for cd in sorted(cands, key=lambda c: -c["ground_m"]):
        if all(_dist_km(cd, k) >= min_km for k in kept):
            kept.append(cd)
    cands = kept

    need = lmr.mode_threshold(mode, model, fixed=bool(cls.get("fixed"))) + env.noise_penalty_db(f, model.get("noise") or "none")
    c_h = float(cls["height_m"])
    c_net = lmr.station_gain_dbi(cls, f) - float(cls.get("loss_db") or 0)
    c_clutter = env.clutter_loss_db(f, c_h, clutter)
    site_tpl = {"height_m": float(station["height_m"]), "power_w": float(station.get("power_w") or 0),
                "gain_dbi": float(station.get("gain_dbi") or 0), "loss_db": float(station.get("loss_db") or 0),
                "freq_mhz": f}
    eirp = coverage.site_eirp(site_tpl)
    s_net = site_tpl["gain_dbi"] - site_tpl["loss_db"]
    c_pow = coverage.w_to_dbm(float(cls.get("power_w") or 0.001))
    direction = mode.get("direction", "two-way")
    # coarse evaluation grid per candidate
    npx = 140
    res_m = 2 * radius_km * 1000 / npx
    step_m = max(mos.resolution_m((s + n) / 2), 20.0)
    for cd in cands:
        bsb = terrain.bbox_around(cd["lat"], cd["lon"], radius_km * 1000)
        lat_rows = np.linspace(bsb[2], bsb[0], npx)
        lon_cols = np.linspace(bsb[1], bsb[3], npx)
        site = dict(site_tpl, lat=cd["lat"], lon=cd["lon"])
        g = coverage._gain_layers(mos, [site], model, env.itm_height(c_h, clutter), clutter,
                                  lat_rows, lon_cols, radius_km, step_m * 2)[0] - c_clutter
        out = g + eirp + c_net
        inn = g + c_pow + c_net + s_net
        lvl = out if direction == "down" else inn if direction == "up" else np.minimum(out, inn)
        lvl = np.where(np.isnan(lvl), -np.inf, lvl)
        # cells on a lat/lon grid: weight by cos(lat) for area
        cell_km2 = (res_m / 1000) ** 2
        cd["area_km2"] = round(float(np.count_nonzero(lvl >= need)) * cell_km2, 1)
        cd["share"] = round(float(np.count_nonzero(lvl >= need)) / max(float(np.count_nonzero(np.isfinite(lvl))), 1), 3)
        fin = lvl[np.isfinite(lvl)]
        # tie-break: average margin over the area, capped so a few very strong cells don't dominate
        cd["margin_db"] = round(float(np.mean(np.clip(fin - need, -20, 30))) if fin.size else -20.0, 1)
    # Rank by coverage (to the nearest 1%), then by average margin.
    cands.sort(key=lambda c: (-round(c["share"], 2), -c["margin_db"]))
    for k, c in enumerate(cands, 1):
        c["rank"] = k
        c["ground_m"] = round(c["ground_m"], 1)
    saturated = len(cands) > 1 and cands[0]["share"] >= 0.95 and cands[min(3, len(cands) - 1)]["share"] >= 0.95
    return {"candidates": cands[:top], "searched": len(cands), "elapsed_s": round(time.time() - t0, 1),
            "need_dbm": round(need, 1), "saturated": saturated, "blocks": [nx, ny],
            "block_km": [round(w_km / nx, 1), round(h_km / ny, 1)]}
