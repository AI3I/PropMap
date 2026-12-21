"""PropMap web service: Longley-Rice coverage maps and path profiles."""
import asyncio
import os
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import coverage, engine, store, terrain

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")


@asynccontextmanager
async def lifespan(_app):
    seed_radios()
    yield


app = FastAPI(title="PropMap", docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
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
    resolution_m: Optional[float] = None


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
            st = await asyncio.to_thread(coverage.run_study, req.sites, req.model.model_dump(),
                                         req.rx.model_dump(), req.radius_km, req.resolution_m)
        except ValueError as e:
            _bad(e)
    return st.summary()


def _study(sid):
    st = coverage.get_study(sid)
    if not st:
        raise HTTPException(404, "study expired; run it again")
    return st


@app.get("/api/coverage/{sid}.png")
def api_png(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
            step_db: float = 6):
    png, _ = _study(sid).render(mode, min_dbm, max_dbm, step_db)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/coverage/{sid}/legend")
def api_legend(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
               step_db: float = 6):
    return _study(sid).render(mode, min_dbm, max_dbm, step_db)[1]


@app.get("/api/coverage/{sid}.kmz")
def api_kmz(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
            step_db: float = 6):
    data = _study(sid).kmz(mode, min_dbm, max_dbm, step_db)
    return Response(data, media_type="application/vnd.google-earth.kmz",
                    headers={"Content-Disposition": f'attachment; filename="coverage-{sid}.kmz"'})


@app.get("/api/coverage/{sid}/at")
def api_at(sid: str, lat: float, lon: float):
    return {"values": _study(sid).value_at(lat, lon)}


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
    return store.put_item("site", doc)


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


def seed_radios():
    if store.get_item("meta", "radios_seeded"):
        return
    for name, f, p, g, l in DEFAULT_RADIOS:
        store.put_item("radio", {"name": name, "freq_mhz": f, "power_w": p, "gain_dbi": g, "loss_db": l})
    store.put_item("meta", {"id": "radios_seeded"})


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
