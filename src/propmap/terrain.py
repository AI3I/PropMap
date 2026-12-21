"""Elevation from AWS Terrain Tiles (Terrarium PNG encoding), cached on disk.

Source data: USGS 3DEP/NED in the US (bare earth, 10-30 m), SRTM / GMTED / ETOPO elsewhere.
https://registry.opendata.aws/terrain-tiles/
"""
import io
import math
import os
import threading
import urllib.request
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from .engine import Mosaic

TILE_URL = os.environ.get("PROPMAP_TILE_URL",
                          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png")
CACHE_DIR = os.environ.get("PROPMAP_TERRAIN_CACHE",
                           os.path.join(os.path.expanduser("~"), ".cache", "propmap", "terrarium"))
MAX_ZOOM = 13
MEM_TILES = 1200   # ~300 MB of decoded float32 tiles

_mem: "OrderedDict[tuple, np.ndarray]" = OrderedDict()
_mem_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=16, thread_name_prefix="terrain")


def lonlat_to_px(lon, lat, zoom):
    W = 256 * 2 ** zoom
    s = min(max(math.sin(math.radians(lat)), -0.9999), 0.9999)
    return (lon + 180) / 360 * W, (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * W


def px_to_lonlat(x, y, zoom):
    W = 256 * 2 ** zoom
    lon = x / W * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / W))))
    return lon, lat


def _decode(png: bytes) -> np.ndarray:
    a = np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.float32)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def _fetch(z, x, y) -> np.ndarray:
    key = (z, x, y)
    with _mem_lock:
        if key in _mem:
            _mem.move_to_end(key)
            return _mem[key]
    path = os.path.join(CACHE_DIR, str(z), str(x), f"{y}.png")
    png = None
    if os.path.exists(path):
        with open(path, "rb") as f:
            png = f.read()
    else:
        req = urllib.request.Request(TILE_URL.format(z=z, x=x, y=y), headers={"User-Agent": "PropMap/1.0"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    png = r.read()
                break
            except Exception:
                if attempt == 2:
                    raise
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{threading.get_ident()}.tmp"
        with open(tmp, "wb") as f:
            f.write(png)
        os.replace(tmp, path)
    arr = _decode(png)
    with _mem_lock:
        _mem[key] = arr
        while len(_mem) > MEM_TILES:
            _mem.popitem(last=False)
    return arr


def zoom_for_radius(radius_km: float) -> int:
    """Pick DEM zoom: ~19 m at z13 (US NED), ~38 m at z12 ... keep mosaics a sane size."""
    if radius_km <= 25:
        return 13
    if radius_km <= 80:
        return 12
    if radius_km <= 200:
        return 11
    return 10


def mosaic(south, west, north, east, zoom) -> Mosaic:
    """Assemble an elevation mosaic covering the given bbox (degrees) at the given zoom."""
    zoom = min(zoom, MAX_ZOOM)
    n = 2 ** zoom
    x0, y0 = lonlat_to_px(west, north, zoom)
    x1, y1 = lonlat_to_px(east, south, zoom)
    tx0, ty0 = max(0, int(x0 // 256) - 1), max(0, int(y0 // 256) - 1)
    tx1, ty1 = min(n - 1, int(x1 // 256) + 1), min(n - 1, int(y1 // 256) + 1)
    tiles = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
    if len(tiles) > 2500:
        raise ValueError(f"area needs {len(tiles)} terrain tiles at z{zoom}; reduce radius")
    arrs = list(_pool.map(lambda t: _fetch(zoom, t[0], t[1]), tiles))
    W, H = (tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256
    data = np.empty((H, W), dtype=np.float32)
    for (tx, ty), a in zip(tiles, arrs):
        data[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = a
    return Mosaic(data, tx0 * 256.0, ty0 * 256.0, zoom)


def bbox_around(lat, lon, radius_m):
    dlat = math.degrees(radius_m / 6371008.8)
    dlon = dlat / max(math.cos(math.radians(lat)), 0.01)
    return lat - dlat, lon - dlon, lat + dlat, lon + dlon
