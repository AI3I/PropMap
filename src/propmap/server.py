"""PropMap web service: Longley-Rice coverage maps and path profiles."""
import asyncio
import json
import os
import threading
import time
import urllib.parse
import urllib.request
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import analysis, coverage, engine, environment, lmr, store, terrain
from . import __version__

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")


@asynccontextmanager
async def lifespan(_app):
    seed_radios()
    upgrade_templates()
    upgrade_templates_v3()
    upgrade_sites_v2()
    yield


app = FastAPI(title="PropMap", version=__version__, docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
_compute = asyncio.Semaphore(1)   # one study at a time: each already uses every core


class Model(BaseModel):
    freq_mhz: float = 146.0
    climate: int = 5
    n0: float = 301
    pol: int = 1
    epsilon: float = 15
    sigma: float = 0.005
    mdvar: int = 1
    time: float = 50
    location: float = 50
    situation: float = 50
    clutter: str = "none"     # environment.CLUTTER key: none, open, suburban, forest, urban, dense
    noise: str = "none"       # environment.NOISE key: none, quiet, rural, residential, city
    study_type: str = "repeater"   # repeater, simplex, aprs, signal: what the study is for
    # Repeater coordination contours (field strength, dBuV/m) for a 0 dBi antenna at coord_height_m
    coord_service_dbu: Optional[float] = None        # None = the band's default (environment.coord_levels)
    coord_interference_dbu: Optional[float] = None
    coord_height_m: float = 9.144
    # TIA TSB-88 coverage criteria (lmr.py): voice quality, area reliability target, location spread
    daq: float = 3.0
    rel_target: float = 0.90
    loc_sigma_db: float = 8.0


class Rx(BaseModel):
    height_m: float = 1.5
    gain_dbi: float = 0
    loss_db: float = 0
    threshold_dbm: float = -110


class CoverageReq(BaseModel):
    sites: list[dict[str, Any]]
    model: Model = Field(default_factory=Model)
    rx: Rx = Field(default_factory=Rx)
    radius_km: float = 40
    auto_radius: bool = False   # size the study to the coverage: probe far out first
    units: str = "imperial"     # for rounding the automatic radius
    resolution_m: Optional[float] = None
    classes: Optional[list[dict[str, Any]]] = None   # station types; None = handheld / mobile / base
    modes: Optional[list[dict[str, Any]]] = None     # None = FM, digital voice, APRS, packet 1200/9600


class ProfileReq(BaseModel):
    a: dict[str, Any]
    b: dict[str, Any]
    model: Model = Field(default_factory=Model)
    rx: Rx = Field(default_factory=Rx)


def _bad(e):
    raise HTTPException(400, str(e))


@app.post("/api/coverage")
async def api_coverage(req: CoverageReq):
    if not 0.5 <= req.radius_km <= 300:
        _bad("radius must be 0.5 … 300 km")
    for s in req.sites:
        for k in ("lat", "lon", "height_m"):
            if k not in s:
                _bad(f"site {s.get('name', '?')} is missing {k}")
    async with _compute:
        try:
            radius, auto = req.radius_km, None
            if req.auto_radius:
                radius, auto = await asyncio.to_thread(coverage.estimate_reach, req.sites, req.model.model_dump(),
                                                       req.rx.model_dump(), req.classes, req.modes, req.units)
            st = await asyncio.to_thread(coverage.run_study, req.sites, req.model.model_dump(),
                                         req.rx.model_dump(), radius, req.resolution_m,
                                         classes=req.classes, modes=req.modes)
        except ValueError as e:
            _bad(e)
    out = st.summary()
    if auto:
        out["auto_radius"] = auto
        out["elapsed_s"] = round(out["elapsed_s"] + auto["probe_s"], 1)
    return out


def _study(sid):
    st = coverage.get_study(sid)
    if not st:
        raise HTTPException(404, "study expired; run it again")
    return st


@app.get("/api/coverage/{sid}.png")
def api_png(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
            step_db: float = 6):
    try:
        png, _ = _study(sid).render(mode, min_dbm, max_dbm, step_db)
    except KeyError:
        raise HTTPException(404, f"no such view: {mode}")
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/coverage/{sid}/legend")
def api_legend(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
               step_db: float = 6):
    try:
        return _study(sid).render(mode, min_dbm, max_dbm, step_db)[1]
    except KeyError:
        raise HTTPException(404, f"no such view: {mode}")


@app.get("/api/coverage/{sid}.kmz")
def api_kmz(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
            step_db: float = 6):
    try:
        data = _study(sid).kmz(mode, min_dbm, max_dbm, step_db)
    except KeyError:
        raise HTTPException(404, f"no such view: {mode}")
    return Response(data, media_type="application/vnd.google-earth.kmz",
                    headers={"Content-Disposition": f'attachment; filename="coverage-{sid}.kmz"'})


@app.get("/api/coverage/{sid}/at")
def api_at(sid: str, lat: float, lon: float):
    values, modes = _study(sid).value_at(lat, lon)
    return {"values": values, "modes": modes}


@app.get("/api/coverage/{sid}")
def api_study(sid: str):
    """Everything a report needs about a study."""
    st = _study(sid)
    return {**st.summary(), "site_details": st.sites, "model": st.model, "rx": st.rx,
            "created": st.created}


@app.get("/api/environment")
def api_environment(freq_mhz: float = 146.0, heights: str = "1.524,9.144"):
    """Clutter loss per environment at the given antenna heights, and noise penalty per environment."""
    hs = [float(h) for h in heights.split(",") if h.strip()][:8]
    d = environment.describe()
    for k, v in d["clutter"].items():
        v["loss_db"] = [round(environment.clutter_loss_db(freq_mhz, h, k), 1) for h in hs]   # same order as heights
    for k, v in d["noise"].items():
        v["penalty_db"] = round(environment.noise_penalty_db(freq_mhz, k), 1)
    return d


class LinksReq(BaseModel):
    sites: list[dict[str, Any]]
    model: Model = Field(default_factory=Model)
    required_dbm: float = -113


@app.post("/api/links")
async def api_links(req: LinksReq):
    async with _compute:
        try:
            return await asyncio.to_thread(analysis.link_matrix, req.sites, req.model.model_dump(), req.required_dbm)
        except ValueError as e:
            _bad(e)


def _compare(a, b, view):
    try:
        return analysis.compare(a, b, view)
    except LookupError as e:
        raise HTTPException(404, str(e))
    except KeyError:
        _bad(f"both studies need the view {view}")


@app.get("/api/compare")
async def api_compare(a: str, b: str, view: str = "signal"):
    r = await asyncio.to_thread(_compare, a, b, view)
    return {k: v for k, v in r.items() if k != "png"}


@app.get("/api/compare.png")
async def api_compare_png(a: str, b: str, view: str = "signal"):
    r = await asyncio.to_thread(_compare, a, b, view)
    return Response(r["png"], media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


class BestSpotReq(BaseModel):
    bounds: list[list[float]]
    station: dict[str, Any]
    cls: dict[str, Any]
    mode: dict[str, Any]
    model: Model = Field(default_factory=Model)
    rx: Rx = Field(default_factory=Rx)
    radius_km: float = 25


@app.post("/api/bestspot")
async def api_bestspot(req: BestSpotReq):
    if not 1 <= req.radius_km <= 150:
        _bad("radius must be 1 … 150 km")
    async with _compute:
        try:
            return await asyncio.to_thread(analysis.best_spots, req.bounds, req.station, req.cls, req.mode,
                                           req.model.model_dump(), req.rx.model_dump(), req.radius_km)
        except ValueError as e:
            _bad(e)


@app.get("/api/elevation")
async def api_elevation(lat: float, lon: float):
    def go():
        mos = terrain.mosaic(lat - 0.001, lon - 0.001, lat + 0.001, lon + 0.001, 13)
        return engine.elevation(mos, lat, lon)
    try:
        return {"elevation_m": round(await asyncio.to_thread(go), 1)}
    except Exception as e:
        raise HTTPException(502, f"terrain unavailable: {e}")


@app.post("/api/profile")
async def api_profile(req: ProfileReq):
    try:
        return await asyncio.to_thread(coverage.path_profile, req.a, req.b, req.model.model_dump(),
                                       req.rx.model_dump())
    except ValueError as e:
        _bad(e)


# ---- saved sites / settings

@app.get("/api/sites")
def sites_list():
    return store.list_items("site")


@app.put("/api/sites")
def sites_put(doc: dict[str, Any]):
    for k in ("name", "lat", "lon"):
        if k not in doc:
            _bad(f"missing {k}")
    return store.put_item("site", {k: v for k, v in doc.items() if k not in LEGACY_SITE_FIELDS})


@app.delete("/api/sites/{item_id}")
def sites_delete(item_id: str):
    store.delete_item("site", item_id)
    return {"ok": True}


@app.get("/api/radios")
def radios_list():
    return store.list_items("radio")


@app.put("/api/radios")
def radios_put(doc: dict[str, Any]):
    for k in ("name", "freq_mhz", "power_w"):
        if doc.get(k) in (None, ""):
            _bad(f"missing {k}")
    if not 20 <= float(doc["freq_mhz"]) <= 20000:
        _bad("frequency must be 20 MHz … 20 GHz (Longley-Rice range)")
    return store.put_item("radio", doc)


@app.delete("/api/radios/{item_id}")
def radios_delete(item_id: str):
    store.delete_item("radio", item_id)
    return {"ok": True}


# Starter radio profiles, written once on first start (deleting them later sticks).
DEFAULT_RADIOS = [
    ("2 m mobile 50 W", 146.52, 50, 3, 1), ("2 m handheld 5 W", 146.52, 5, 0, 0),
    ("2 m repeater 100 W", 146.94, 100, 6, 3), ("70 cm mobile 40 W", 446.0, 40, 5, 1.5),
    ("70 cm handheld 5 W", 446.0, 5, 0, 0), ("GMRS mobile 50 W", 462.675, 50, 3, 1),
    ("GMRS handheld 5 W", 462.675, 5, 0, 0), ("FRS handheld 2 W", 462.5625, 2, 0, 0),
    ("MURS 2 W", 151.82, 2, 0, 0), ("CB mobile 4 W", 27.185, 4, 2, 1),
    ("6 m mobile 100 W", 52.525, 100, 2, 1), ("1.25 m mobile 50 W", 223.5, 50, 3, 1),
    ("AREDN 5.8 GHz dish", 5800.0, 0.5, 27, 0.5),
]


# Extra fields for templates: antenna presets and repeater (duplex) settings.
TEMPLATE_EXTRA = {
    "2 m repeater 100 W": {"kind": "repeater", "antenna": "custom", "input_mhz": 146.34, "duplexer": "cavity", "duplexer_db": 1.3},
    "2 m handheld 5 W": {"antenna": "duck", "gain_dbi": -2}, "70 cm handheld 5 W": {"antenna": "duck", "gain_dbi": -2},
}
REPEATER_TEMPLATES = [
    # name, output MHz, W, dBi, feedline dB, extra
    ("10 m repeater 50 W (split site)", 29.62, 50, 2.1, 1, {"kind": "repeater", "antenna": "dipole", "input_mhz": 29.52, "duplexer": "none", "duplexer_db": 0}),
    ("6 m repeater 50 W", 53.05, 50, 5.1, 1.5, {"kind": "repeater", "antenna": "fd2", "input_mhz": 52.05, "duplexer": "cavity", "duplexer_db": 1.5}),
    ("2 m repeater 50 W", 146.94, 50, 8.1, 2, {"kind": "repeater", "antenna": "col6", "input_mhz": 146.34, "duplexer": "cavity", "duplexer_db": 1.3}),
    ("1.25 m repeater 50 W", 224.5, 50, 5.1, 2, {"kind": "repeater", "antenna": "col3", "input_mhz": 222.9, "duplexer": "cavity", "duplexer_db": 1.2}),
    ("70 cm repeater 50 W", 444.5, 50, 8.1, 2.5, {"kind": "repeater", "antenna": "col6", "input_mhz": 449.5, "duplexer": "cavity", "duplexer_db": 1.2}),
    ("33 cm repeater 25 W", 927.5, 25, 8.1, 3, {"kind": "repeater", "antenna": "col6", "input_mhz": 902.5, "duplexer": "cavity", "duplexer_db": 1.5}),
    ("23 cm repeater 10 W", 1282.5, 10, 8.1, 3, {"kind": "repeater", "antenna": "col6", "input_mhz": 1270.5, "duplexer": "cavity", "duplexer_db": 1.5}),
]

DATA_TEMPLATES = [
    ("AREDN 2.4 GHz sector node", 2397.0, 0.4, 15, 0.5, {"antenna": "custom", "bw": 120, "fb": 20}),
    ("AREDN 2.4 GHz omni node", 2397.0, 0.4, 10, 0.5, {"antenna": "custom"}),
    ("AREDN 5.8 GHz sector node", 5805.0, 0.4, 17, 0.5, {"antenna": "custom", "bw": 90, "fb": 25}),
    ("AREDN 900 MHz omni node", 912.0, 0.5, 8, 1, {"antenna": "custom"}),
    ("Wi-Fi access point 2.4 GHz", 2437.0, 0.1, 5, 0.5, {"antenna": "custom"}),
]

def _template_doc(name, f, p, g, l, extra=None):
    d = {"name": name, "freq_mhz": f, "power_w": p, "gain_dbi": g, "loss_db": l, "kind": "station", "template": True}
    d.update(TEMPLATE_EXTRA.get(name, {}))
    d.update(extra or {})
    return d


def _all_templates():
    return ([_template_doc(*row) for row in DEFAULT_RADIOS] + [_template_doc(*row) for row in REPEATER_TEMPLATES]
            + [_template_doc(*row) for row in DATA_TEMPLATES])


def seed_radios():
    """Write the starter templates once; mark untouched ones from before templates existed."""
    if not store.get_item("meta", "radios_seeded"):
        for row in DEFAULT_RADIOS:
            store.put_item("radio", _template_doc(*row))
        store.put_item("meta", {"id": "radios_seeded"})
        store.put_item("meta", {"id": "templates_marked"})
        for row in REPEATER_TEMPLATES + DATA_TEMPLATES:
            store.put_item("radio", _template_doc(*row))
        store.put_item("meta", {"id": "templates_v2"})
        store.put_item("meta", {"id": "templates_v3"})
        return
    if not store.get_item("meta", "templates_marked"):
        defaults = {row[0]: _template_doc(*row) for row in DEFAULT_RADIOS}
        for r in store.list_items("radio"):
            d = defaults.get(r.get("name"))
            if d and "template" not in r and all(r.get(k) == d[k] for k in ("freq_mhz", "power_w", "gain_dbi", "loss_db")):
                store.put_item("radio", {**r, "template": True})
        store.put_item("meta", {"id": "templates_marked"})


def upgrade_templates():
    """v2: repeater templates, and repeater/antenna fields on untouched starter templates."""
    if store.get_item("meta", "templates_v2"):
        return
    have = {r.get("name"): r for r in store.list_items("radio")}
    for row in REPEATER_TEMPLATES:
        if row[0] not in have:
            store.put_item("radio", _template_doc(*row))
    for name, extra in TEMPLATE_EXTRA.items():
        r = have.get(name)
        if r and r.get("template") and "kind" not in r:
            store.put_item("radio", {**r, **extra})
    store.put_item("meta", {"id": "templates_v2"})


def upgrade_templates_v3():
    """v3: AREDN / Wi-Fi data templates."""
    if store.get_item("meta", "templates_v3"):
        return
    have = {r.get("name") for r in store.list_items("radio")}
    for row in DATA_TEMPLATES:
        if row[0] not in have:
            store.put_item("radio", _template_doc(*row))
    store.put_item("meta", {"id": "templates_v3"})


# Fields locations carried before the equipment moved to the Study tab (locations are places now).
LEGACY_SITE_FIELDS = ("power_w", "freq_mhz", "gain_dbi", "loss_db", "radio_id", "enabled", "az", "bw", "fb",
                      "radius_km", "rx_site_id")


def upgrade_sites_v2():
    """sites_v2: locations keep name, group, color, position, notes and usual antenna height only."""
    if store.get_item("meta", "sites_v2"):
        return
    for site in store.list_items("site"):
        if any(k in site for k in LEGACY_SITE_FIELDS):
            store.put_item("site", {k: v for k, v in site.items() if k not in LEGACY_SITE_FIELDS})
    store.put_item("meta", {"id": "sites_v2"})


@app.post("/api/radios/templates/restore")
def radios_restore_templates():
    """Bring back any starter template that was deleted (matched by name)."""
    have = {r.get("name") for r in store.list_items("radio") if r.get("template")}
    added = [store.put_item("radio", t) for t in _all_templates() if t["name"] not in have]
    return {"restored": len(added)}


@app.get("/api/lmr")
def api_lmr():
    return lmr.describe()


@app.get("/api/coord-levels")
def api_coord_levels(f: float):
    svc, itf = environment.coord_levels(f)
    return {"service_dbu": svc, "interference_dbu": itf, "building_loss_db": round(environment.building_loss_db(f), 1)}


@app.get("/api/version")
def api_version():
    return {"version": __version__}


# Place search (address, city, ZIP...) through OpenStreetMap's Nominatim. Its usage policy asks
# for an identifying User-Agent, at most one request a second, and caching: all done here.
_GEO_URL = os.environ.get("PROPMAP_GEOCODER", "https://nominatim.openstreetmap.org/search")
_geo_cache: "OrderedDict[str, list]" = OrderedDict()
_geo_lock = threading.Lock()
_geo_last = [0.0]


@app.get("/api/geocode")
def api_geocode(q: str):
    q = " ".join(q.split())[:200]
    if len(q) < 2:
        _bad("type a place to search for")
    key = q.lower()
    if key in _geo_cache:
        _geo_cache.move_to_end(key)
        return _geo_cache[key]
    url = _GEO_URL + "?" + urllib.parse.urlencode({"q": q, "format": "jsonv2", "limit": 6, "addressdetails": 0})
    req = urllib.request.Request(url, headers={"User-Agent": f"PropMap/{__version__} (+https://github.com/AI3I/PropMap)",
                                               "Accept-Language": "en"})
    with _geo_lock:
        wait = 1.05 - (time.monotonic() - _geo_last[0])
        if wait > 0:
            time.sleep(wait)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                raw = json.load(r)
        except Exception as e:
            raise HTTPException(502, f"place search is unavailable right now ({type(e).__name__})")
        finally:
            _geo_last[0] = time.monotonic()
    out = []
    for h in raw:
        try:
            s_, n_, w_, e_ = (float(v) for v in h.get("boundingbox", []))
            bbox = [s_, w_, n_, e_]
        except ValueError:
            bbox = None
        out.append({"name": h.get("display_name", ""), "lat": float(h["lat"]), "lon": float(h["lon"]),
                    "kind": h.get("type") or h.get("category") or "", "bbox": bbox})
    _geo_cache[key] = out
    while len(_geo_cache) > 500:
        _geo_cache.popitem(last=False)
    return out


@app.get("/api/settings")
def settings_get():
    return store.get_item("settings", "default") or {}


@app.put("/api/settings")
def settings_put(doc: dict[str, Any]):
    doc["id"] = "default"
    return store.put_item("settings", doc)


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC), name="static")
