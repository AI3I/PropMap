"""Coverage studies, rendering and path profiles."""
import io
import copy
import math
import os
import pickle
import re
import threading
import time
import uuid
import zipfile
from collections import OrderedDict
from xml.sax.saxutils import escape

import numpy as np
from PIL import Image

from . import engine, environment as env, lmr, store, terrain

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
    """IARU R.1 S-meter above 30 MHz: S9 = -93 dBm, 6 dB per unit. Labelled IARU: radio meters differ."""
    if dbm >= -93:
        u = f"S9+{round(dbm + 93)}" if dbm > -92.5 else "S9"
    else:
        s = 9 + (dbm + 93) / 6
        u = "S0" if s < 0.5 else f"S{round(s)}"
    return f"{u} (IARU)"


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


def _isolines(g, level, min_len=4):
    """Marching squares on grid g at level: joined polylines of (row, col) points, interpolated along cell
    edges. Cells off the grid count as below the level, so outlines close at the study edge."""
    g = np.pad(g, 1, constant_values=-1.0)
    a = g >= level
    idx = (a[:-1, :-1].astype(np.uint8) << 3) | (a[:-1, 1:].astype(np.uint8) << 2) | (a[1:, 1:].astype(np.uint8) << 1) | a[1:, :-1].astype(np.uint8)
    rows, cols = np.nonzero((idx != 0) & (idx != 15))

    def edge_pt(r, c, e):    # point on edge e of cell (r, c): 0 top, 1 right, 2 bottom, 3 left
        (r0, c0), (r1, c1) = (((r, c), (r, c + 1)), ((r, c + 1), (r + 1, c + 1)), ((r + 1, c), (r + 1, c + 1)), ((r, c), (r + 1, c)))[e]
        v0, v1 = g[r0, c0], g[r1, c1]
        t = 0.5 if v1 == v0 else min(max((level - v0) / (v1 - v0), 0.0), 1.0)
        return (round(r0 + t * (r1 - r0) - 1, 3), round(c0 + t * (c1 - c0) - 1, 3))

    table = {1: [(3, 2)], 2: [(2, 1)], 3: [(3, 1)], 4: [(0, 1)], 5: [(3, 0), (2, 1)], 6: [(0, 2)], 7: [(3, 0)],
             8: [(3, 0)], 9: [(0, 2)], 10: [(0, 1), (3, 2)], 11: [(0, 1)], 12: [(3, 1)], 13: [(2, 1)], 14: [(3, 2)]}
    nbr = {}
    for r, c in zip(rows.tolist(), cols.tolist()):
        for e0, e1 in table[int(idx[r, c])]:
            p, q = edge_pt(r, c, e0), edge_pt(r, c, e1)
            if p != q:
                nbr.setdefault(p, []).append(q)
                nbr.setdefault(q, []).append(p)
    lines, seen = [], set()

    def walk(start):
        ln, cur, prev = [start], start, None
        while True:
            nxt = next((n for n in nbr[cur] if n != prev and (cur, n) not in seen), None)
            if nxt is None:
                return ln
            seen.add((cur, nxt)); seen.add((nxt, cur))
            ln.append(nxt)
            prev, cur = cur, nxt
            if cur == start:
                return ln

    for p in sorted(nbr, key=lambda k: len(nbr[k]) != 1):   # open ends first, then loops
        while any((p, n) not in seen for n in nbr[p]):
            ln = walk(p)
            if len(ln) >= min_len:
                lines.append(ln)
    return lines


def coord_levels(model):
    """Service and interference contour levels (dBuV/m): the study's, or the band's defaults."""
    svc, itf = env.coord_levels(float(model["freq_mhz"]))
    s, i = model.get("coord_service_dbu"), model.get("coord_interference_dbu")
    return (svc if s is None else float(s)), (itf if i is None else float(i))


def site_itm(site, model):
    m = dict(model)
    if site.get("freq_mhz"):
        m["freq_mhz"] = site["freq_mhz"]
    return engine.itm_params(m)


def duplexer_db(site):
    """Insertion loss of a duplexer shared by TX and RX (0 when not duplex or when split-site)."""
    if not site.get("duplex") or split_rx(site):
        return 0.0
    return max(0.0, float(site.get("duplexer_db") or 0))


def split_rx(site):
    """The separate receive site of a split-site repeater, or None."""
    r = site.get("rx_site") if site.get("duplex") else None
    if not r or r.get("lat") is None or r.get("lon") is None:
        return None
    if engine.distance(float(site["lat"]), float(site["lon"]), float(r["lat"]), float(r["lon"])) < 30:
        return None   # same spot: treat as a normal duplex site
    return r


def input_mhz(site, model):
    out = float(site.get("freq_mhz") or model["freq_mhz"])
    f = site.get("input_mhz") if site.get("duplex") else None
    return float(f) if f and 20 <= float(f) <= 20000 else out


def site_eirp(site):
    p_dbm = w_to_dbm(float(site.get("power_w", 50)))
    return p_dbm + float(site.get("gain_dbi", 0)) - float(site.get("loss_db", 0)) - duplexer_db(site)


# ---------------------------------------------------------------- studies

class Study:
    def __init__(self, sites, model, rx, lat_rows, lon_cols, bounds, signal, elapsed, dem_zoom, res_m,
                 radius_km=None, classes=None, class_grids=None, dist_km=None, modes=None, env_info=None, coord=None,
                 coord10=None):
        self.coord = coord        # field strength exceeded 50% of the time (service contour), dBuV/m
        self.coord10 = coord10    # exceeded 10% of the time (interference contour)
        self.id = uuid.uuid4().hex[:12]
        self.sites, self.model, self.rx = sites, model, rx
        self.lat_rows, self.lon_cols, self.bounds = lat_rows, lon_cols, bounds
        self.signal = signal                      # (nsites, h, w) float32 dBm, NaN outside radius
        with np.errstate(invalid="ignore"):
            filled = np.where(np.isnan(signal), -np.inf, signal)
            self.best = filled.max(axis=0)        # -inf where nothing reaches
            self.best_idx = filled.argmax(axis=0).astype(np.int16)                      # small types: these
            self.count = (filled >= rx["threshold_dbm"]).sum(axis=0).astype(np.int16)  # grids can be huge
        self.elapsed, self.dem_zoom, self.res_m = elapsed, dem_zoom, res_m
        self.radius_km = radius_km
        self.classes = classes or []              # station types (handheld / mobile / base ...)
        # key -> {"two": best min(out,in), "up": best station->site, "down": best site->station}, dBm, -inf = no path
        self.class_grids = class_grids or {}
        self.dist_km = dist_km                    # distance to the nearest transmitting site
        self.modes = modes or []
        self.env_info = env_info or {"noise_db": 0.0}
        self.noise_db = float(self.env_info.get("noise_db", 0.0))
        self.created = time.time()

    def _grid(self, c, m):
        return self.class_grids[c["key"]][DIR_KEYS[m.get("direction", "two-way")]]

    def req(self, m, c=None):
        """What a mode needs here for a station type: TSB-88 threshold (static for a fixed station) plus the
        local noise penalty."""
        return lmr.mode_threshold(m, self.model, fixed=bool(c and c.get("fixed"))) + self.noise_db

    def sigma(self):
        return float(self.model.get("loc_sigma_db") or lmr.DEFAULT_SIGMA)

    def target(self):
        return float(self.model.get("rel_target") or lmr.DEFAULT_TARGET)

    def tile_rel(self, c, m):
        """TSB-88 tile reliability per cell: probability that a location there reaches the mode's criterion."""
        g = self._grid(c, m)
        rel = lmr.tile_reliability(np.where(np.isfinite(g), g - self.req(m, c), -np.inf), self.sigma())
        return np.where(np.isfinite(g), rel, np.nan)

    def class_stats(self, c, m):
        """How usable one mode is for one station type, and out to what distance."""
        # TSB-88: each cell's tile reliability (chance a location there meets the criterion); ranges and
        # area figures are means of tile reliabilities.
        rel = self.tile_rel(c, m)
        in_area = np.isfinite(rel)
        target = self.target()
        n_area = int(np.count_nonzero(in_area))
        share = float(np.nanmean(rel)) if n_area else 0.0      # service area reliability over the study area
        d = self.dist_km[in_area]
        cov = rel[in_area]
        rmax = float(self.radius_km or (d.max() if d.size else 0))
        # Distance rings about 1/100 of the radius wide (1 mi in a 100 mi study). Rings next to the
        # site hold only a few cells, so they don't count until they have enough to mean anything.
        bw = max(rmax / 100, 0.25, self.res_m / 1000)
        nb = max(1, int(math.ceil(rmax / bw)))
        idx = np.clip((d / bw).astype(int), 0, nb - 1)
        tot = np.bincount(idx, minlength=nb)
        hit = np.bincount(idx, weights=cov, minlength=nb)
        frac = np.where(tot > 0, hit / np.maximum(tot, 1), np.nan)
        def reach(level, fr=frac):
            for k in range(nb):
                if tot[k] >= 12 and fr[k] < level:
                    return round(k * bw, 2)
            return round(rmax, 2)

        works = cov >= 0.5
        far = float(np.percentile(d[works], 98)) if works.any() else 0.0
        # Finer rings for the client's "by distance" table (25 mi / 40 km bands).
        rb = max(rmax / 64, 0.25)
        rn = max(1, int(math.ceil(rmax / rb)))
        ri = np.clip((d / rb).astype(int), 0, rn - 1)
        rings = {"bw_km": round(rb, 4), "tot": np.bincount(ri, minlength=rn).tolist(),
                 "hit": np.round(np.bincount(ri, weights=cov, minlength=rn), 1).tolist()}
        rating = ("Excellent" if share >= 0.8 else "Good" if share >= 0.6 else "Fair" if share >= 0.35
                  else "Limited" if share >= 0.1 else "Very limited")
        note = ""
        direction = m.get("direction", "two-way")
        if direction != "down" and self.sites:
            site_w = sorted(float(s.get("power_w") or 0) for s in self.sites)[len(self.sites) // 2]
            cw = float(c.get("power_w") or 0)
            if direction == "up":
                note = f"Only the site has to hear you: your {cw:g} W sets the range."
            elif cw > 0 and site_w > 0:
                diff = 10 * math.log10(site_w / cw)
                if diff >= 1:
                    note = (f"Talk-back limited: {cw:g} W gets back to the site {diff:.0f} dB weaker "
                            f"than the site's {site_w:g} W reaches you.")
                elif diff <= -1:
                    note = f"Limited by the site's {site_w:g} W, not by this station."
        return {"class": c["key"], "mode": m["key"], "share": round(share, 3), "rating": rating,
                "area_km2": round(int(np.count_nonzero(cov >= target)) * (self.res_m / 1000) ** 2, 1),
                "solid_km": reach(target), "usable_km": reach(0.5), "target": target, "need_dbm": round(self.req(m, c), 1),
                "far_km": round(far, 2), "note": note, "rings": rings}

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
                "lat_mid": lat_mid, "radius_km": self.radius_km, "env": self.env_info,
                "classes": [{k: c.get(k) for k in ("key", "name", "power_w", "gain_dbi", "height_m")} for c in self.classes],
                "modes": [{k: m.get(k) for k in ("key", "name", "required_dbm", "tech", "ref_dbm", "direction", "note")} for m in self.modes],
                "criteria": {"daq": float(self.model.get("daq") or lmr.DEFAULT_DAQ), "target": self.target(), "sigma_db": self.sigma()},
                "matrix": [self.class_stats(c, m) for m in self.modes for c in self.classes],
                "coord": self.coord_stats()}

    def coord_stats(self):
        if self.coord is None:
            return None
        cell_km2 = (self.res_m / 1000) ** 2
        f = float(self.sites[0].get("freq_mhz") or self.model["freq_mhz"]) if self.sites else float(self.model["freq_mhz"])
        out = {"height_m": float(self.model.get("coord_height_m") or 9.144), "contours": []}
        levels = dict(zip(("service", "interference"), coord_levels(self.model)))
        for key, label in (("service", "Service"), ("interference", "Interference")):
            dbu = levels[key]
            grid = self.coord if key == "service" or self.coord10 is None else self.coord10
            m = grid >= dbu
            d = self.dist_km[m]
            out["contours"].append({"key": key, "label": label, "dbu": dbu,
                                    "dbm_0dbi": round(dbu - 20 * math.log10(f) - 77.2, 1),
                                    "time_pct": 50 if key == "service" or self.coord10 is None else 10,
                                    "area_km2": round(int(np.count_nonzero(m)) * cell_km2, 1),
                                    "typical_km": round(float(np.percentile(d, 50)), 1) if d.size else 0.0,
                                    "far_km": round(float(np.percentile(d, 98)), 1) if d.size else 0.0,
                                    "edge": bool(d.size and np.percentile(d, 98) >= 0.97 * self.radius_km)})
        return out

    def contours(self, c, m):
        """Outlines of where coverage really reaches, for one station type x mode: the tile-reliability
        isolines at the reliable target and at 50%, as lat/lon polylines. A light 3 x 3 average first,
        so single-cell speckle doesn't turn into hundreds of tiny loops."""
        rel = np.nan_to_num(self.tile_rel(c, m), nan=0.0)
        # coarsened to about 500 x 500 cells, then a 3 x 3 average: outlines follow terrain-scale
        # coverage rather than every hilltop pixel, and stay quick on a Raspberry Pi
        k = max(1, math.ceil(math.sqrt(rel.size / 250_000)))   # trace on about 500 x 500 cells
        h, w = (rel.shape[0] // k) * k, (rel.shape[1] // k) * k
        g = rel[:h, :w].reshape(h // k, k, w // k, k).mean(axis=(1, 3))
        p = np.pad(g, 1, mode="edge")
        sm = sum(p[i:i + g.shape[0], j:j + g.shape[1]] for i in range(3) for j in range(3)) / 9.0
        rows = np.arange(len(self.lat_rows)); cols = np.arange(len(self.lon_cols))
        out = {}
        for name, level in (("reliable", self.target()), ("usable", 0.5)):
            lines = _isolines(sm, level, min_len=24)     # drop specks under ~12 cells around
            out[name] = [[[round(float(np.interp(r * k + (k - 1) / 2, rows, self.lat_rows)), 5),
                           round(float(np.interp(q * k + (k - 1) / 2, cols, self.lon_cols)), 5)]
                          for r, q in ln[::2] + [ln[-1]]] for ln in lines]
        return out

    def value_at(self, lat, lon):
        (s, w), (n, e) = self.bounds
        if not (s <= lat <= n and w <= lon <= e):
            return None, []
        c = int(np.clip(np.searchsorted(self.lon_cols, lon), 0, len(self.lon_cols) - 1))
        r = int(np.clip(np.searchsorted(-self.lat_rows, -lat), 0, len(self.lat_rows) - 1))
        out = []
        for i, site in enumerate(self.sites):
            v = float(self.signal[i, r, c])
            if not math.isnan(v):
                out.append({"name": site.get("name"), "dbm": round(v, 1), "s": s_units(v),
                            "uv": round(dbm_to_uv(v), 3)})
        out.sort(key=lambda x: -x["dbm"])
        modes = []
        for m in self.modes:
            row = []
            for k in self.classes:
                v = float(self._grid(k, m)[r, c])
                if math.isfinite(v):
                    mg = v - self.req(m, k)
                    rl = float(lmr.tile_reliability(mg, self.sigma()))
                    row.append({"name": k["name"], "margin_db": round(mg, 1), "reliability": round(rl, 3), "ok": rl >= self.target()})
            if row:
                modes.append({"name": m["name"], "classes": row})
        return out, modes

    def render(self, mode="signal", min_dbm=None, max_dbm=None, step_db=6, hide=(), scale="db"):
        """hide: legend entries (by position) to leave transparent, so single bands can be turned off."""
        thr = self.rx["threshold_dbm"]
        lo = thr if min_dbm is None else min_dbm
        hi = lo + 50 if max_dbm is None else max_dbm
        grid = self.best
        margin = mode.startswith("cm:")
        if margin:   # station type x mode: color by margin over that mode's requirement
            _, ck, mk = (mode.split(":") + ["", ""])[:3]
            c = next((x for x in self.classes if x["key"] == ck), None)
            m = next((x for x in self.modes if x["key"] == mk), None)
            if c is None or m is None:
                raise KeyError(mode)
            grid = self._grid(c, m)
            thr = self.req(m, c)
            rel = self.tile_rel(c, m)
            dir_label = {"two-way": "both ways", "up": "you → site", "down": "site → you"}[m.get("direction", "two-way")]
            lo = thr if min_dbm is None else min_dbm
            hi = lo + 50 if max_dbm is None else max_dbm
        h, w = grid.shape
        rgba = np.zeros((h, w, 4), dtype=np.uint8)
        mask = grid >= lo
        legend, masks = [], []   # masks[i] = the cells legend entry i colors
        if mode == "coord":
            if self.coord is None:
                raise KeyError(mode)
            svc, itf = coord_levels(self.model)
            g10 = self.coord if self.coord10 is None else self.coord10
            inside = self.coord >= svc
            for m, col, lab, sub in ((inside, (46, 139, 87), f"≥ {svc:g} dBµV/m, 50% of the time", "service contour"),
                                     ((g10 >= itf) & ~inside, (240, 170, 40), f"≥ {itf:g} dBµV/m, 10% of the time", "interference contour")):
                rgba[m, :3] = col
                rgba[m, 3] = 255
                masks.append(m)
                legend.append({"label": lab, "sub": sub, "color": "#%02x%02x%02x" % col})
        elif mode == "best":
            for i, s in enumerate(self.sites):
                m = mask & (self.best_idx == i)
                rgba[m, :3] = _hex(s.get("color"))
                rgba[m, 3] = 255
                masks.append(m)
                legend.append({"label": s.get("name", f"site {i + 1}"), "color": s.get("color", "#3366ff")})
        elif mode == "overlap":
            cnt = np.where(mask, (self.signal >= lo).sum(axis=0), 0) if lo != thr else np.where(mask, self.count, 0)
            for k in range(1, max(int(cnt.max()), 1) + 1):
                m = cnt == k
                col = OVERLAP[min(k, len(OVERLAP)) - 1]
                rgba[m, :3] = col
                rgba[m, 3] = 255
                masks.append(m)
                legend.append({"label": f"{k} site{'s' if k > 1 else ''}", "color": "#%02x%02x%02x" % col})
        elif scale == "s" and not margin:   # S-meter bands (IARU R.1, VHF/UHF): S1 … S9 by 6 dB, then S9+10 … +40
            edges = [-93 - 6 * (9 - k) for k in range(1, 10)] + [-83, -73, -63, -53]
            names = [f"S{k}" for k in range(1, 10)] + ["S9+10", "S9+20", "S9+30", "S9+40"]
            first = max([i for i, e in enumerate(edges) if e <= lo] or [0])
            edges, names = edges[first:], names[first:]
            if min_dbm is None:
                edges[0] = min(edges[0], lo)
            nb = len(edges)
            lut = np.array([ramp_color(k / max(nb - 1, 1)) for k in range(nb)], dtype=np.uint8)
            band = np.clip(np.searchsorted(np.array(edges), np.where(mask, grid, lo), side="right") - 1, 0, nb - 1)
            rgba[..., :3] = lut[band]
            rgba[..., 3] = np.where(mask, 255, 0)
            for k in range(nb - 1, -1, -1):
                masks.append(lambda k=k: mask & (band == k))   # built only if that band is hidden
                lab = f"≥ {names[k]}" if k == nb - 1 else f"{names[k]} … {names[k + 1]}"
                legend.append({"label": lab, "sub": f"{edges[k]:.0f} dBm" + ("" if k == nb - 1 else f" … {edges[k + 1]:.0f}"),
                               "color": "#%02x%02x%02x" % tuple(lut[k])})
        else:
            step = max(float(step_db), 1.0)
            nb = max(1, int(math.ceil((hi - lo) / step)))
            band = np.clip(np.floor((np.where(mask, grid, lo) - lo) / step), 0, nb - 1).astype(int)
            lut = np.array([ramp_color(k / max(nb - 1, 1)) for k in range(nb)], dtype=np.uint8)
            rgba[..., :3] = lut[band]
            rgba[..., 3] = np.where(mask, 255, 0)
            for k in range(nb - 1, -1, -1):
                a = lo + k * step
                masks.append(lambda k=k: mask & (band == k))   # built only if that band is hidden
                if margin:   # station-type maps: label by fade margin over the threshold
                    m0 = a - thr
                    lab = f"≥ +{m0:.0f} dB margin" if k == nb - 1 else f"+{m0:.0f} … +{m0 + step:.0f} dB"
                    legend.append({"label": lab, "sub": dir_label, "color": "#%02x%02x%02x" % tuple(lut[k])})
                else:
                    lab = f"≥ {a:.0f} dBm" if k == nb - 1 else f"{a:.0f} … {a + step:.0f}"
                    legend.append({"label": lab, "sub": s_units(a), "color": "#%02x%02x%02x" % tuple(lut[k])})
            if margin and min_dbm is None:   # TSB-88 tile reliability bands instead of raw margin
                rgba[:] = 0
                legend, masks = [], []
                t = self.target()
                bands = [(0.97, 1.01, (0, 104, 55), "≥ 97%"), (0.95, 0.97, (49, 163, 84), "95 … 97%"),
                         (t, 0.95, (120, 198, 121), f"{t * 100:.0f} … 95%") if t < 0.95 else None,
                         (0.75, t, (254, 196, 79), f"75 … {t * 100:.0f}%"), (0.5, 0.75, (236, 112, 20), "50 … 75%")]
                for b in bands:
                    if not b:
                        continue
                    lo_, hi_, col, lab = b
                    mm = (rel >= lo_) & (rel < hi_)
                    rgba[mm, :3] = col
                    rgba[mm, 3] = 255
                    masks.append(mm)
                    legend.append({"label": lab, "sub": f"of places reach it · {dir_label}", "color": "#%02x%02x%02x" % col})
        for i in hide:
            if 0 <= i < len(masks):
                rgba[masks[i]() if callable(masks[i]) else masks[i], 3] = 0
                legend[i]["hidden"] = True
        buf = io.BytesIO()
        Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=False, compress_level=6)
        return buf.getvalue(), legend

    def kmz(self, mode="signal", min_dbm=None, max_dbm=None, step_db=6, hide=(), scale="db"):
        """Google Earth needs an equirectangular overlay: resample rows from mercator."""
        png, legend = self.render(mode, min_dbm, max_dbm, step_db, hide, scale)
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
MAX_STUDIES = int(os.environ.get("PROPMAP_MEM_STUDIES", "12"))   # studies held in memory (~70 MB per million cells each)
# Recent studies are also saved next to the database, so a restart or update doesn't drop the map a
# browser is showing. Only files this server wrote are read back (ids are 12 hex characters).
STUDY_DIR = os.environ.get("PROPMAP_STUDIES") or os.path.join(os.path.dirname(os.path.abspath(store.DB_PATH)), "studies")
MAX_SAVED = int(os.environ.get("PROPMAP_SAVED_STUDIES", "8"))
SAVED_BUDGET = float(os.environ.get("PROPMAP_SAVED_GB", "5")) * 1e9   # disk for recent studies, newest kept
_SID = re.compile(r"^[0-9a-f]{12}$")


def _save_study(st):
    try:
        os.makedirs(STUDY_DIR, exist_ok=True)
        tmp = os.path.join(STUDY_DIR, f".{st.id}.tmp")
        with open(tmp, "wb") as f:
            pickle.dump(st, f, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, os.path.join(STUDY_DIR, f"{st.id}.pkl"))
        files = sorted((e for e in os.scandir(STUDY_DIR) if e.name.endswith(".pkl")), key=lambda e: e.stat().st_mtime, reverse=True)
        total = 0
        for n, e in enumerate(files):          # newest first: keep within the count and the disk budget
            total += e.stat().st_size
            if n >= MAX_SAVED or (n > 0 and total > SAVED_BUDGET):
                os.remove(e.path)
    except OSError:
        pass   # saving is a convenience; the study still works from memory


def _kept_path(sid):
    if not _SID.match(sid or ""):
        raise ValueError("bad id")
    return os.path.join(STUDY_DIR, "kept", f"{sid}.pkl")


def save_kept(st, sid):
    """A study someone chose to keep: stored for good (not pruned like the recent ones)."""
    path = _kept_path(sid)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        pickle.dump(st, f, protocol=pickle.HIGHEST_PROTOCOL)
    os.replace(tmp, path)


def open_kept(sid):
    """Load a kept study into memory under its own id (only files this server wrote are read)."""
    try:
        with open(_kept_path(sid), "rb") as f:
            st = pickle.load(f)
    except (OSError, ValueError, pickle.UnpicklingError, EOFError, AttributeError):
        return None
    st.id = sid
    _studies[sid] = st
    while len(_studies) > MAX_STUDIES:
        _studies.popitem(last=False)
    return st


def delete_saved(sid):
    try:
        os.remove(_kept_path(sid))
    except (OSError, ValueError):
        pass


def get_study(sid):
    st = _studies.get(sid)
    if st is None and _SID.match(sid or ""):
        path = os.path.join(STUDY_DIR, f"{sid}.pkl")
        try:
            with open(path, "rb") as f:
                st = pickle.load(f)
        except (OSError, pickle.UnpicklingError, EOFError, AttributeError):
            return None
        _studies[sid] = st
        while len(_studies) > MAX_STUDIES:
            _studies.popitem(last=False)
    return st


DEFAULT_CLASSES = [
    # handheld: TSB-88 Table D 4 antenna (gain None); mobile: quarter-wave at roof center, Table D 3 (-1 dBd)
    {"key": "handheld", "name": "Handheld", "power_w": 5, "gain_dbi": None, "portable": True, "height_m": 1.524},
    {"key": "mobile", "name": "Mobile", "power_w": 50, "gain_dbi": 1.15, "height_m": 1.524},
    {"key": "base", "name": "Base", "power_w": 50, "gain_dbi": 4, "height_m": 9.144, "fixed": True},
]


DIR_KEYS = {"two-way": "two", "up": "up", "down": "down"}

# Signal each mode needs for reliable use with a typical radio (dBm), and which way it must work.
DEFAULT_MODES = [
    {"key": "fm", "name": "FM voice", "tech": "fm25", "ref_dbm": -119.0, "direction": "two-way",
     "note": "TSB-88 Table A-1, analog FM ±5 kHz: faded threshold for the DAQ from the 12 dB SINAD sensitivity."},
    {"key": "digital", "name": "Digital voice", "tech": "dmr", "ref_dbm": -119.0, "direction": "two-way",
     "note": "TSB-88 Table A-1, DMR: faded threshold for the DAQ from the 5% BER sensitivity."},
    {"key": "aprs", "name": "APRS 1200", "required_dbm": -110, "direction": "two-way",
     "note": "Your beacon must reach a digipeater or igate, and its packets must reach you; needs clean audio."},
    {"key": "pkt1200", "name": "Packet 1200", "required_dbm": -110, "direction": "two-way",
     "note": "Connected mode (BBS, Winlink): both ends must decode; retries slow it near the edge."},
    {"key": "pkt9600", "name": "Packet 9600", "required_dbm": -104, "direction": "two-way",
     "note": "About 6 dB more than 1200 baud, and a flat audio path (data port)."},
]


# Cap on cells per study. Lower it on slow hardware (e.g. PROPMAP_MAX_CELLS=300000 on a Raspberry Pi 4).
MAX_CELLS = int(os.environ.get("PROPMAP_MAX_CELLS", "1500000"))
# Automatic resolution aims for about this many cells (a quick study); only a resolution you pick
# goes finer, up to MAX_CELLS.
AUTO_CELLS = min(MAX_CELLS, int(os.environ.get("PROPMAP_AUTO_CELLS", "300000")))
# This server's speed: seconds per million cells per site, learned from its own studies (seeded from
# PROPMAP_SEC_PER_MCELL), so the page can say how long a study will take before it starts.
SEC_PER_MCELL = float(os.environ.get("PROPMAP_SEC_PER_MCELL", "60"))


def _rate_path():
    return os.path.join(STUDY_DIR, "speed.txt")


def _load_rate():
    global SEC_PER_MCELL
    try:
        with open(_rate_path()) as f:
            SEC_PER_MCELL = float(f.read().strip())
    except (OSError, ValueError):
        pass


_load_rate.__doc__ = "read the learned speed back at startup"


def _learn_rate(cells, nsites, elapsed):
    """Blend this run into the speed estimate (studies under 50,000 cells are mostly overhead)."""
    global SEC_PER_MCELL
    work = cells * max(nsites, 1) / 1e6
    if work < 0.05 or elapsed <= 0:
        return
    SEC_PER_MCELL = round(0.6 * SEC_PER_MCELL + 0.4 * (elapsed / work), 2)
    try:
        os.makedirs(STUDY_DIR, exist_ok=True)
        with open(_rate_path(), "w") as f:
            f.write(str(SEC_PER_MCELL))
    except OSError:
        pass


def run_study(sites, model, rx, radius_km, resolution_m=None, max_cells=None, classes=None, modes=None, keep=True):
    if not sites:
        raise ValueError("no sites enabled")
    for s in sites:
        f = float(s.get("freq_mhz") or model["freq_mhz"])
        if not 20 <= f <= 20000:
            raise ValueError(f"{s.get('name', 'site')}: {f:g} MHz is outside the 20 MHz … 20 GHz Longley-Rice range")
    classes = DEFAULT_CLASSES if classes is None else classes
    modes = DEFAULT_MODES if modes is None else modes
    for i, m in enumerate(modes):
        m.setdefault("key", f"m{i}")
        m.setdefault("name", m["key"])
        if m.get("direction") not in DIR_KEYS:
            m["direction"] = "two-way"
        if m.get("tech") not in lmr.TECH and m.get("required_dbm") is None:
            m["required_dbm"] = rx["threshold_dbm"]
        m["required_dbm"] = round(lmr.mode_threshold(m, model), 1)   # TSB-88 faded performance threshold for voice
    for i, c in enumerate(classes):
        c.setdefault("key", f"c{i}")
        if not 0.5 <= float(c.get("height_m") or 0) <= 3000:
            raise ValueError(f"{c.get('name', 'station')}: antenna height must be 0.5 … 3000 m")
    t0 = time.time()
    max_cells = max_cells or MAX_CELLS
    radius_m = float(radius_km) * 1000
    boxes = [terrain.bbox_around(s["lat"], s["lon"], radius_m) for s in sites]
    boxes += [terrain.bbox_around(r["lat"], r["lon"], 1000) for r in map(split_rx, sites) if r]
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
    auto_px = min(1000.0, math.sqrt(min(max_cells, AUTO_CELLS)))
    stride = (resolution_m / dem_res) if resolution_m else max(1.0, span_px / auto_px)
    stride = max(stride, math.sqrt((x1 - x0) * (y1 - y0) / max_cells), 0.5)
    ncols, nrows = max(2, int(math.ceil((x1 - x0) / stride))), max(2, int(math.ceil((y1 - y0) / stride)))
    xs = x0 + (np.arange(ncols) + 0.5) * stride
    ys = y0 + (np.arange(nrows) + 0.5) * stride
    lon_cols = np.array([terrain.px_to_lonlat(x, 0, zoom)[0] for x in xs])
    lat_rows = np.array([terrain.px_to_lonlat(0, y, zoom)[1] for y in ys])
    w_lon, n_lat = terrain.px_to_lonlat(x0, y0, zoom)
    e_lon, s_lat = terrain.px_to_lonlat(x0 + ncols * stride, y0 + nrows * stride, zoom)
    res_m = stride * dem_res

    # Path gain (antenna pattern minus ITM loss) per site, for each distinct receive height.
    # Received level is then just arithmetic: EIRP + path gain + receive antenna net gain,
    # and the return path uses the same loss (reciprocity) with the station's own power.
    step_m = max(dem_res, 10.0)
    clutter = model.get("clutter") or "none"
    f_net = float(model["freq_mhz"])
    eh = lambda h: round(env.itm_height(h, clutter), 2)     # terrain-model height (top of clutter if higher)
    coord_h = float(model.get("coord_height_m") or 9.144)
    want_coord = (model.get("study_type") or "repeater") == "repeater"
    heights = {eh(rx["height_m"])} | {eh(c["height_m"]) for c in classes} | ({round(coord_h, 2)} if want_coord else set())
    gain = {}
    for h in heights:
        gain[h] = _gain_layers(mos, sites, model, h, clutter, lat_rows, lon_cols, radius_km, step_m)
    eirp = np.array([site_eirp(s) for s in sites], dtype=np.float32)[:, None, None]
    # Talk-in (station -> repeater receiver): input frequency, and the receive site for split-site systems.
    gain_in, site_net_in = _talkin_layers(gain, mos, sites, model, clutter, lat_rows, lon_cols, radius_km, step_m)
    rx_net = float(rx.get("gain_dbi", 0)) - float(rx.get("loss_db", 0))
    rx_clutter = env.clutter_loss_db(f_net, rx["height_m"], clutter)
    signal = gain[eh(rx["height_m"])] + eirp + rx_net - rx_clutter

    class_grids = {}
    for c in classes:
        c["gain_dbi"] = round(lmr.station_gain_dbi(c, f_net), 2)   # a handheld left blank: TSB-88 Table D 4
        c["clutter_db"] = round(env.clutter_loss_db(f_net, c["height_m"], clutter), 1)
        if c.get("indoor"):      # building entry loss, on top of the clutter outside
            c["building_db"] = round(float(c["building_db"]) if c.get("building_db") is not None else env.building_loss_db(f_net), 1)
            c["clutter_db"] = round(c["clutter_db"] + c["building_db"], 1)
        g = gain[eh(c["height_m"])] - c["clutter_db"]
        g_in = gain_in[eh(c["height_m"])] - c["clutter_db"]
        net = float(c.get("gain_dbi") or 0) - float(c.get("loss_db") or 0)
        talk_out = g + eirp + net                                                        # site -> station
        talk_in = g_in + w_to_dbm(float(c.get("power_w") or 0.001)) + net + site_net_in  # station -> site
        best = lambda a: np.where(np.isnan(a), -np.inf, a).max(axis=0).astype(np.float32)
        class_grids[c["key"]] = {"two": best(np.minimum(talk_out, talk_in)), "up": best(talk_in), "down": best(talk_out)}

    # Coordination: field strength (dBuV/m) for a 0 dBi antenna at coord_h, terrain only (no receive clutter).
    coord = coord10 = None
    if want_coord:
        f_out = np.array([float(s.get("freq_mhz") or f_net) for s in sites], dtype=np.float32)[:, None, None]
        with np.errstate(invalid="ignore"):
            dbu = gain[round(coord_h, 2)] + eirp + 20 * np.log10(f_out) + 77.2
            coord = np.where(np.isnan(dbu), -np.inf, dbu).max(axis=0).astype(np.float32)
            # interference contour: the level exceeded 10% of the time, F(50,10)
            g10 = _gain_layers(mos, sites, dict(model, time=10.0), round(coord_h, 2), clutter, lat_rows, lon_cols, radius_km, step_m)
            dbu10 = g10 + eirp + 20 * np.log10(f_out) + 77.2
            coord10 = np.where(np.isnan(dbu10), -np.inf, dbu10).max(axis=0).astype(np.float32)

    # Distance to the nearest site, for "solid / usable out to X" ranges.
    la = np.radians(lat_rows)[:, None]
    lo = np.radians(lon_cols)[None, :]
    dist = None
    for s in sites:
        p, l = math.radians(s["lat"]), math.radians(s["lon"])
        hv = np.sin((la - p) / 2) ** 2 + np.cos(la) * math.cos(p) * np.sin((lo - l) / 2) ** 2
        d = (2 * 6371.0088 * np.arcsin(np.sqrt(np.minimum(hv, 1.0)))).astype(np.float32)
        dist = d if dist is None else np.minimum(dist, d)

    st = Study(sites, model, rx, lat_rows, lon_cols, [[s_lat, w_lon], [n_lat, e_lon]],
               signal, time.time() - t0, zoom, res_m, radius_km=float(radius_km), classes=classes,
               class_grids=class_grids, dist_km=dist, modes=modes,
               env_info=env_info(model, rx_clutter), coord=coord, coord10=coord10)
    if not keep:
        return st
    _learn_rate(ncols * nrows, len(sites), st.elapsed)
    _studies[st.id] = st
    while len(_studies) > MAX_STUDIES:
        _studies.popitem(last=False)
    threading.Thread(target=_save_study, args=(st,), daemon=True).start()
    return st


def probe_limit_km(f_mhz):
    """How far the reach probe looks: farther on the low bands, where tropospheric paths run long."""
    return 300.0 if f_mhz < 100 else 240.0 if f_mhz < 500 else 160.0 if f_mhz < 1500 else 100.0


def estimate_reach(sites, model, rx, classes=None, modes=None, units="imperial"):
    """Find how big a study needs to be: a coarse study far out, then the farthest distance (over
    every station type and mode) where coverage thins out to 1 location in 10, plus a margin.
    Returns (radius_km, info)."""
    f = max(float(s.get("freq_mhz") or model["freq_mhz"]) for s in sites)
    limit = probe_limit_km(f)
    st = run_study(copy.deepcopy(sites), dict(model, study_type="simplex"), rx, limit, max_cells=30000,   # no contours needed
                   classes=copy.deepcopy(classes), modes=copy.deepcopy(modes), keep=False)
    def fringe(g, thr):
        # Out to where only 1 location in 10 still works: the ragged edge of coverage, without
        # chasing an isolated hilltop that happens to hear it from far away.
        in_area = np.isfinite(g)
        d, cov = st.dist_km[in_area], (g >= thr)[in_area]
        bw = limit / 40
        idx = np.clip((d / bw).astype(int), 0, 39)
        tot, hit = np.bincount(idx, minlength=40), np.bincount(idx, weights=cov, minlength=40)
        for k in range(40):
            if tot[k] and hit[k] / tot[k] < 0.1:
                return k * bw
        return limit

    if st.classes and st.modes:
        reach = max(fringe(st._grid(c, m), st.req(m, c)) for c in st.classes for m in st.modes)
    else:
        reach = fringe(st.best, float(rx["threshold_dbm"]) + st.noise_db)
    unit = 1.609344 if units == "imperial" else 1.0
    radius = min(limit, max(8.0, reach * 1.1))
    radius = min(limit, math.ceil(radius / (5 * unit)) * 5 * unit)     # round up to 5 mi / 5 km
    return radius, {"probe_km": limit, "reach_km": round(reach, 1), "beyond": reach >= limit * 0.97,
                    "probe_s": round(st.elapsed, 1)}


def _gain_layers(mos, sites, model, rx_itm_h, clutter, lat_rows, lon_cols, radius_km, step_m):
    """Path gain (pattern - ITM loss - site clutter loss) per site, receiver at rx_itm_h."""
    rxp = engine.RxParams(rx_itm_h, 0.0)
    layers = []
    for s in sites:
        f = float(s.get("freq_mhz") or model["freq_mhz"])
        tx = engine.TxSite(float(s["lat"]), float(s["lon"]), env.itm_height(s["height_m"], clutter), 0.0,
                           float(s.get("az") or 0), float(s.get("bw") or 0), float(s.get("fb") or 25))
        g = engine.coverage(mos, site_itm(s, model), tx, rxp, lat_rows, lon_cols,
                            float(s.get("radius_km") or radius_km) * 1000, step_m, 600)
        layers.append(g - env.clutter_loss_db(f, s["height_m"], clutter))
    return np.stack(layers)


def _talkin_layers(gain, mos, sites, model, clutter, lat_rows, lon_cols, radius_km, step_m):
    """Path gain toward each site's receiver, per terrain-model height, and the receiver's net gain.

    Same-site duplex: the uplink path is the downlink path at the input frequency, so only the
    frequency term changes (about 20 log10(f_in / f_out)). Split-site: the path goes to the
    receive site instead, computed with its own location, height and antenna."""
    net_in, split = [], []
    for i, s in enumerate(sites):
        r = split_rx(s)
        if r:
            split.append(i)
            net_in.append(float(r.get("gain_dbi") or 0) - float(r.get("loss_db") or 0))
        else:
            net_in.append(float(s.get("gain_dbi", 0)) - float(s.get("loss_db", 0)) - duplexer_db(s))
    corr = np.array([0.0 if i in split else -20 * math.log10(input_mhz(s, model) / float(s.get("freq_mhz") or model["freq_mhz"]))
                     for i, s in enumerate(sites)], dtype=np.float32)[:, None, None]
    out = {}
    for h, g in gain.items():
        gi = g + corr
        if split:
            rxs = []
            for i in split:
                s, r = sites[i], split_rx(sites[i])
                reach = float(s.get("radius_km") or radius_km) + engine.distance(s["lat"], s["lon"], r["lat"], r["lon"]) / 1000
                rxs.append({"lat": float(r["lat"]), "lon": float(r["lon"]), "height_m": float(r.get("height_m") or s["height_m"]),
                            "freq_mhz": input_mhz(s, model), "radius_km": reach,
                            "az": r.get("az"), "bw": r.get("bw"), "fb": r.get("fb")})
            layers = _gain_layers(mos, rxs, model, h, clutter, lat_rows, lon_cols, radius_km, step_m)
            for k, i in enumerate(split):
                gi[i] = np.where(np.isnan(g[i]), np.nan, layers[k])   # keep to the study radius
        out[h] = gi
    return out, np.array(net_in, dtype=np.float32)[:, None, None]


def env_info(model, rx_clutter_db=0.0):
    clutter = model.get("clutter") or "none"
    noise = model.get("noise") or "none"
    f = float(model["freq_mhz"])
    return {"clutter": clutter, "clutter_label": env.CLUTTER.get(clutter, env.CLUTTER["none"])[0],
            "noise": noise, "noise_label": env.NOISE.get(noise, env.NOISE["none"])[0],
            "noise_db": round(env.noise_penalty_db(f, noise), 1), "rx_clutter_db": round(rx_clutter_db, 1)}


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
    clutter = model.get("clutter") or "none"
    ca, cb = env.clutter_loss_db(freq, ha, clutter), env.clutter_loss_db(freq, hb, clutter)
    itm = engine.p2p(params, env.itm_height(ha, clutter), env.itm_height(hb, clutter), elev, d)
    itm["loss_db"] += ca + cb   # through the clutter at each end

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
        thr = float(rxs.get("threshold_dbm", rx_default["threshold_dbm"])) + noise_db
        return {"dbm": round(dbm, 1), "s": s_units(dbm), "uv": round(dbm_to_uv(dbm), 3),
                "margin_db": round(dbm - thr, 1)}

    noise_db = env.noise_penalty_db(freq, model.get("noise") or "none")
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
        "clutter_a_db": round(ca, 1), "clutter_b_db": round(cb, 1), "noise_db": round(noise_db, 1),
        "mode": ("diffraction over terrain (path blocked)" if obstructed and itm["mode"] == 1 else itm["mode_name"]),
        "itm_warnings": itm["warnings"],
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


_load_rate()
