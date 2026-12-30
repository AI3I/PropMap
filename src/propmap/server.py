"""PropMap web service: Longley-Rice coverage maps and path profiles."""
import asyncio
import math
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Any, Optional

from contextvars import ContextVar

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import analysis, auth, coverage, engine, environment, lmr, mail, store, terrain
from . import __version__

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")


@asynccontextmanager
async def lifespan(_app):
    seed_radios()
    upgrade_templates()
    upgrade_templates_v3()
    upgrade_sites_v2()
    setup_accounts()
    yield


app = FastAPI(title="PropMap", version=__version__, docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
_compute = asyncio.Semaphore(1)   # one study at a time: each already uses every core

# ---------------------------------------------------------------- accounts
# Every page and API call needs a signed-in user except the sign-in page itself and its assets.
# The user is kept in a context variable so plain (threaded) endpoints can see who is asking.
_user: ContextVar[Optional[dict]] = ContextVar("user", default=None)
OPEN_PATHS = {"/api/login", "/api/version", "/api/reset/request", "/api/reset/check", "/api/reset/confirm"}
OWNED_KINDS = ("site", "settings", "saved")


def me():
    return _user.get()


def uid():
    u = _user.get()
    return u["id"] if u else None


def setup_accounts():
    """First start with accounts: import the old nginx login (keeping its passwords) and give
    everything saved so far to the first admin."""
    path = os.environ.get("PROPMAP_IMPORT_HTPASSWD") or os.path.join(os.path.dirname(store.DB_PATH), "import.htpasswd")
    names = auth.import_htpasswd(path)
    if names:
        print(f"PropMap: imported {', '.join(names)} from {path} as administrator(s)", flush=True)
    admins = auth.active_admins()
    if admins:
        first = sorted(admins, key=lambda u: u["created"])[0]
        store.adopt_unowned(OWNED_KINDS, first["id"])
        old = store.get_item("settings", "default", first["id"])   # settings used to be one shared row
        if old and not store.get_item("settings", first["id"], first["id"]):
            store.put_item("settings", {**old, "id": first["id"]}, first["id"])
    elif not auth.user_count():
        print("PropMap: no users yet. Add an administrator with:  propmap-user add NAME --admin", flush=True)


@app.middleware("http")
async def require_login(request: Request, call_next):
    path = request.url.path
    user = auth.session_user(request.cookies.get(auth.SESSION_COOKIE))
    if user is None and path.startswith("/api/") and path not in OPEN_PATHS:
        return JSONResponse({"detail": "sign in first"}, status_code=401)
    token = _user.set(user)
    try:
        return await call_next(request)
    finally:
        _user.reset(token)


def _admin():
    u = me()
    if not u or not u["admin"] or u.get("acting_by"):
        raise HTTPException(403, "only an administrator can do that")
    return u


class LoginReq(BaseModel):
    username: str
    password: str


@app.post("/api/login")
async def api_login(req: LoginReq, request: Request, response: Response):
    token = await asyncio.to_thread(auth.sign_in, req.username, req.password)
    if not token:
        await asyncio.sleep(1)   # slow down guessing
        raise HTTPException(401, "wrong user name or password")
    secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie(auth.SESSION_COOKIE, token, max_age=auth.SESSION_DAYS * 86400, httponly=True,
                        samesite="lax", secure=secure, path="/")
    return {"ok": True}


@app.post("/api/logout")
def api_logout(request: Request, response: Response):
    auth.sign_out(request.cookies.get(auth.SESSION_COOKIE))
    response.delete_cookie(auth.SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def api_me():
    return me()


# An administrator can act as another user, to set up their locations, settings and studies.
# Everything then happens as that user (the administrator's own powers are off) until they stop.
# Both are logged.
@app.post("/api/users/{user_id}/act")
def api_act_as(user_id: str, request: Request):
    a = _admin()
    target = auth.get_user(user_id) or _bad("no such user")
    if user_id == a["id"]:
        _bad("that's you")
    if target["disabled"]:
        _bad("that account is disabled")
    auth.act_as(request.cookies.get(auth.SESSION_COOKIE), user_id)
    print(f"PropMap: administrator {a['username']} is acting as {target['username']}", flush=True)
    return {"ok": True}


@app.post("/api/act/stop")
def api_act_stop(request: Request):
    u = me()
    if not u or not u.get("acting_by"):
        _bad("you aren't acting as anyone")
    auth.act_as(request.cookies.get(auth.SESSION_COOKIE), None)
    print(f"PropMap: administrator {u['acting_by']['username']} stopped acting as {u['username']}", flush=True)
    return {"ok": True}


class ProfileReq(BaseModel):
    name: Optional[str] = None
    callsign: Optional[str] = None
    email: Optional[str] = None


@app.put("/api/me/profile")
def api_my_profile(req: ProfileReq):
    """Your own name, callsign and email address (blank clears one; left out keeps it)."""
    try:
        return auth.update_user(uid(), email=req.email, name=req.name, callsign=req.callsign)
    except ValueError as e:
        _bad(e)


# Password reset by email. The answer never says whether a name or address exists.
class ResetReq(BaseModel):
    login: str


@app.post("/api/reset/request")
async def api_reset_request(req: ResetReq):
    if not mail.enabled():
        raise HTTPException(503, "password reset by email isn't set up here: ask your PropMap administrator")
    got = await asyncio.to_thread(auth.reset_request, req.login)
    if got:
        try:
            await asyncio.to_thread(mail.send_reset, *got)
        except Exception as e:   # say so in the log; the visitor gets the same answer either way
            print(f"PropMap: couldn't send the reset email for {got[0]['username']}: {e}", flush=True)
    return {"ok": True}


class ResetToken(BaseModel):
    token: str
    password: Optional[str] = None


@app.post("/api/reset/check")
def api_reset_check(req: ResetToken):
    u = auth.reset_user(req.token)
    if not u:
        raise HTTPException(400, "this reset link has expired or was already used: ask for a new one")
    return {"username": u["username"]}


@app.post("/api/reset/confirm")
async def api_reset_confirm(req: ResetToken, request: Request, response: Response):
    try:
        u = await asyncio.to_thread(auth.reset_password, req.token, req.password)
    except ValueError as e:
        _bad(e)
    token = await asyncio.to_thread(auth.sign_in, u["username"], req.password)
    secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie(auth.SESSION_COOKIE, token, max_age=auth.SESSION_DAYS * 86400, httponly=True,
                        samesite="lax", secure=secure, path="/")
    return {"ok": True}


class PasswordReq(BaseModel):
    current: str
    new: str


@app.put("/api/me/password")
def api_my_password(req: PasswordReq, request: Request, response: Response):
    u = me()
    if u.get("acting_by"):
        _bad(f"you're acting as {u['username']}: change their password in Manage users")
    if not auth.sign_in(u["username"], req.current):
        raise HTTPException(400, "the current password is wrong")
    try:
        auth.update_user(u["id"], password=req.new)
    except ValueError as e:
        _bad(e)
    token = auth.sign_in(u["username"], req.new)   # the change signs out every session: start a new one here
    secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie(auth.SESSION_COOKIE, token, max_age=auth.SESSION_DAYS * 86400, httponly=True,
                        samesite="lax", secure=secure, path="/")
    return {"ok": True}


class UserReq(BaseModel):
    username: Optional[str] = None
    password: Optional[str] = None
    role: Optional[str] = None      # user | power | manager | admin (or the older admin flag)
    admin: Optional[bool] = None
    disabled: Optional[bool] = None
    email: Optional[str] = None
    name: Optional[str] = None
    callsign: Optional[str] = None


@app.get("/api/users")
def api_users():
    _admin()
    return auth.list_users()


def _role(req):
    """(admin, power) from a request: its role, else the older admin flag; (None, None) = unchanged."""
    if req.role is not None:
        return auth.role_flags(req.role)
    return (req.admin, None if req.admin is None else 0)


@app.post("/api/users")
def api_user_add(req: UserReq):
    _admin()
    try:
        admin, power = _role(req)
        return auth.add_user(req.username, req.password, bool(admin), email=req.email, name=req.name, callsign=req.callsign, power=power or 0)
    except ValueError as e:
        _bad(e)


@app.put("/api/users/{user_id}")
def api_user_update(user_id: str, req: UserReq):
    a = _admin()
    target = auth.get_user(user_id) or _bad("no such user")
    try:
        admin, power = _role(req)
    except ValueError as e:
        _bad(e)
    losing_admin = (admin is False or req.disabled is True) and target["admin"] and not target["disabled"]
    if losing_admin and len(auth.active_admins()) <= 1:
        _bad("that would leave no administrator: make someone else an administrator first")
    if user_id == a["id"] and req.disabled:
        _bad("you can't disable your own account")
    try:
        return auth.update_user(user_id, req.username, req.password, admin, req.disabled, req.email, req.name, req.callsign, power)
    except ValueError as e:
        _bad(e)


@app.delete("/api/users/{user_id}")
def api_user_delete(user_id: str):
    a = _admin()
    target = auth.get_user(user_id) or _bad("no such user")
    if user_id == a["id"]:
        _bad("you can't delete your own account")
    if target["admin"] and not target["disabled"] and len(auth.active_admins()) <= 1:
        _bad("that would leave no administrator")
    for s in store.list_items("saved", user_id):
        coverage.delete_saved(s["id"])
    store.give_shared(user_id, a["id"])   # shared locations stay, now owned by the admin who removed the user
    store.delete_owned(user_id)
    auth.delete_user(user_id)
    return {"ok": True}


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
                if req.resolution_m:   # a picked cell size caps the radius at what the cell limit allows
                    cap = req.resolution_m * math.sqrt(coverage.MAX_CELLS) / 2000
                    if radius > cap:
                        radius = cap
                        auto["capped_by_resolution"] = True
            st = await asyncio.to_thread(coverage.run_study, req.sites, req.model.model_dump(),
                                         req.rx.model_dump(), radius, req.resolution_m,
                                         classes=req.classes, modes=req.modes)
        except ValueError as e:
            _bad(e)
    st.owner = uid()
    out = st.summary()
    if auto:
        out["auto_radius"] = auto
        out["elapsed_s"] = round(out["elapsed_s"] + auto["probe_s"], 1)
    return out



def _study(sid):
    st = coverage.get_study(sid)
    if not st:
        raise HTTPException(404, "study expired; run it again")
    owner = getattr(st, "owner", None)
    if owner and owner != uid() and not (me() or {}).get("admin"):
        raise HTTPException(404, "study expired; run it again")
    return st


def _hide(v):
    """hide=2,5 -> (2, 5): legend entries to leave off the map."""
    return tuple(int(x) for x in v.split(",") if x.strip().isdigit())


@app.get("/api/coverage/{sid}.png")
def api_png(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
            step_db: float = 6, hide: str = "", scale: str = "db"):
    try:
        png, _ = _study(sid).render(mode, min_dbm, max_dbm, step_db, _hide(hide), scale)
    except KeyError:
        raise HTTPException(404, f"no such view: {mode}")
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/coverage/{sid}/legend")
def api_legend(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
               step_db: float = 6, hide: str = "", scale: str = "db"):
    try:
        return _study(sid).render(mode, min_dbm, max_dbm, step_db, _hide(hide), scale)[1]
    except KeyError:
        raise HTTPException(404, f"no such view: {mode}")


@app.get("/api/coverage/{sid}.kmz")
def api_kmz(sid: str, mode: str = "signal", min_dbm: Optional[float] = None, max_dbm: Optional[float] = None,
            step_db: float = 6, hide: str = "", scale: str = "db"):
    try:
        data = _study(sid).kmz(mode, min_dbm, max_dbm, step_db, _hide(hide), scale)
    except KeyError:
        raise HTTPException(404, f"no such view: {mode}")
    return Response(data, media_type="application/vnd.google-earth.kmz",
                    headers={"Content-Disposition": f'attachment; filename="coverage-{sid}.kmz"'})


@app.get("/api/coverage/{sid}/contours")
async def api_contours(sid: str, cls: str, mode: str):
    st = _study(sid)
    c = next((x for x in st.classes if x["key"] == cls), None)
    m = next((x for x in st.modes if x["key"] == mode), None)
    if c is None or m is None:
        raise HTTPException(404, "no such station type or mode in this study")
    return await asyncio.to_thread(st.contours, c, m)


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

# Locations are private to their owner unless shared. Shared locations are seen by Power Users, site
# managers and administrators (a plain user sees only their own); only Site Managers and
# administrators share, unshare, edit or delete them.
SITE_META = ("shared", "owner", "owner_name", "mine")


def _site_out(doc, owner, shared, names=None):
    names = names if names is not None else {}
    mine = owner == uid()
    return {**doc, "shared": shared, "mine": mine,
            "owner_name": "" if mine else names.get(owner) or auth.display_name(auth.get_user(owner))}


# A new account starts with a few famous high places to try things on: mountaintops (height from the
# terrain) and skyscrapers (height from the structure: the antenna goes at the roof). Added once, the
# first time a user with no locations of their own opens PropMap; delete them like any location.
EXAMPLE_SITES = [
    ("Examples: mountaintops", "#e6194b", [
        ("Mount Everest", 27.9881, 86.9250, 10, "Highest point on Earth, 8,849 m / 29,032 ft (Nepal / China)"),
        ("Denali", 63.0692, -151.0063, 10, "Highest point in North America, 6,190 m / 20,310 ft (Alaska)"),
        ("Mount Whitney", 36.5785, -118.2923, 10, "Highest point in the contiguous US, 4,421 m / 14,505 ft (California)"),
        ("Pikes Peak", 38.8402, -105.0444, 10, "4,302 m / 14,115 ft (Colorado); broadcast and repeater site"),
        ("Mount Mitchell", 35.7650, -82.2652, 10, "Highest point east of the Mississippi, 2,037 m / 6,684 ft (North Carolina)"),
        ("Mount Washington", 44.2706, -71.3033, 10, "Highest point in the Northeast, 1,917 m / 6,288 ft (New Hampshire)"),
    ]),
    ("Examples: skyscrapers", "#4363d8", [
        ("Burj Khalifa", 25.1972, 55.2744, 585, "Tallest building, 828 m to the spire; antenna at the 585 m roof (Dubai)"),
        ("Empire State Building", 40.7484, -73.9857, 381, "Roof 381 m / 1,250 ft; broadcast mast to 443 m (New York)"),
        ("Willis Tower", 41.8789, -87.6359, 442, "Roof 442 m / 1,450 ft; antennas to 527 m (Chicago)"),
        ("CN Tower", 43.6426, -79.3871, 447, "SkyPod 447 m / 1,465 ft; broadcast mast to 553 m (Toronto)"),
    ]),
]


def _seed_examples(user_id):
    key = f"seeded-{user_id}"
    if store.get_item("meta", key, user_id):
        return
    if not store.list_items("site", user_id):
        for group, color, rows in EXAMPLE_SITES:
            for name, lat, lon, h, notes in rows:
                store.put_row("site", {"name": name, "group": group, "color": color, "lat": lat, "lon": lon,
                                       "height_m": h, "notes": notes}, user_id, False)
    store.put_item("meta", {"id": key}, user_id)


@app.get("/api/sites")
def sites_list():
    _seed_examples(uid())
    names = {u["id"]: auth.display_name(u) for u in auth.list_users()}
    rows = store.list_visible("site", uid()) if me()["power"] else \
        [(d, o, sh) for d, o, sh in store.list_visible("site", uid()) if o == uid()]
    return [_site_out(d, o, sh, names) for d, o, sh in rows]


@app.put("/api/sites")
def sites_put(doc: dict[str, Any]):
    for k in ("name", "lat", "lon"):
        if k not in doc:
            _bad(f"missing {k}")
    want_shared = doc.get("shared")
    doc = {k: v for k, v in doc.items() if k not in LEGACY_SITE_FIELDS and k not in SITE_META}
    row = doc.get("id") and store.get_row("site", doc["id"])
    admin = me()["sites"]
    if row and row[1] != uid() and not row[2]:   # someone else's private id: never touch it, save a new one
        doc.pop("id"); row = None
    if row and row[2] and not admin:
        raise HTTPException(403, "only a Site Manager or an administrator can change a shared location")
    shared = bool(want_shared) if admin and want_shared is not None else bool(row and row[2])
    owner = row[1] if row else uid()
    return _site_out(store.put_row("site", doc, owner, shared), owner, shared)


@app.delete("/api/sites/{item_id}")
def sites_delete(item_id: str):
    row = store.get_row("site", item_id)
    if row and row[2] and not me()["sites"]:
        raise HTTPException(403, "only a Site Manager or an administrator can delete a shared location")
    if row and (row[1] == uid() or row[2]):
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
    return {"version": __version__, "max_cells": coverage.MAX_CELLS, "auto_cells": coverage.AUTO_CELLS,
            "sec_per_mcell": coverage.SEC_PER_MCELL, "reset_by_email": mail.enabled()}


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
    return store.get_item("settings", uid(), uid()) or {}


@app.put("/api/settings")
def settings_put(doc: dict[str, Any]):
    doc["id"] = uid()
    return store.put_item("settings", doc, uid())


# ---- saved studies: a study you keep (named), stored with its grids so it opens without re-running

class SaveReq(BaseModel):
    study_id: str
    name: str


@app.get("/api/saved")
def saved_list():
    return sorted(store.list_items("saved", uid()), key=lambda d: -d.get("created", 0))


@app.post("/api/saved")
async def saved_add(req: SaveReq):
    st = _study(req.study_id)
    name = req.name.strip()[:80] or "Study"
    sid = os.urandom(6).hex()
    await asyncio.to_thread(coverage.save_kept, st, sid)
    f = st.model.get("freq_mhz")
    doc = {"id": sid, "name": name, "created": time.time(), "study_type": st.model.get("study_type"),
           "sites": [x.get("name") for x in st.sites], "freq_mhz": f, "radius_km": st.radius_km,
           "resolution_m": round(st.res_m, 1)}
    return store.put_item("saved", doc, uid())


@app.put("/api/saved/{item_id}")
def saved_rename(item_id: str, doc: dict[str, Any]):
    cur = store.get_item("saved", item_id, uid()) or _bad("no such saved study")
    return store.put_item("saved", {**cur, "name": str(doc.get("name") or cur["name"]).strip()[:80]}, uid())


@app.delete("/api/saved/{item_id}")
def saved_delete(item_id: str):
    if store.get_item("saved", item_id, uid()):
        coverage.delete_saved(item_id)
        store.delete_item("saved", item_id, uid())
    return {"ok": True}


@app.post("/api/saved/{item_id}/open")
async def saved_open(item_id: str):
    if not store.get_item("saved", item_id, uid()):
        _bad("no such saved study")
    st = await asyncio.to_thread(coverage.open_kept, item_id)
    if st is None:
        _bad("this saved study's data is missing")
    st.owner = uid()
    return {**st.summary(), "site_details": st.sites}


@app.get("/")
def index(request: Request):
    if "reset" in request.query_params or auth.session_user(request.cookies.get(auth.SESSION_COOKIE)) is None:
        return FileResponse(os.path.join(STATIC, "login.html"), headers={"Cache-Control": "no-store"})
    return HTMLResponse(_index_html(), headers={"Cache-Control": "no-store"})


@app.get("/report")
def report_page():
    return HTMLResponse(_index_html("report.html"), headers={"Cache-Control": "no-store"})


def _index_html(page="index.html"):
    """index.html with ?v=<modified time> on its script and stylesheet, so a deploy is picked up at
    once instead of a browser keeping a cached app.js / app.css from before."""
    with open(os.path.join(STATIC, page), encoding="utf-8") as f:
        html = f.read()
    def stamp(m):
        path = os.path.join(STATIC, m.group(1))
        return f'"/static/{m.group(1)}?v={int(os.path.getmtime(path))}"' if os.path.isfile(path) else m.group(0)
    return re.sub(r'"/static/([\w.-]+\.(?:js|css))"', stamp, html)


app.mount("/static", StaticFiles(directory=STATIC), name="static")
