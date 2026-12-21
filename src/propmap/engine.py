"""ctypes binding for core/librfcore.so (NTIA ITM + coverage loop)."""
import ctypes as C
import math
import os
from dataclasses import dataclass

import numpy as np

_LIB_PATH = os.environ.get(
    "PROPMAP_LIB",
    os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "core", "librfcore.so"),
)
_lib = C.CDLL(_LIB_PATH)

_dp = C.POINTER(C.c_double)
_fp = C.POINTER(C.c_float)


class Dem(C.Structure):
    _fields_ = [("data", _fp), ("w", C.c_int), ("h", C.c_int),
                ("px0", C.c_double), ("py0", C.c_double), ("zoom", C.c_int)]


class ItmParams(C.Structure):
    _fields_ = [("freq_mhz", C.c_double), ("climate", C.c_int), ("n0", C.c_double),
                ("pol", C.c_int), ("epsilon", C.c_double), ("sigma", C.c_double),
                ("mdvar", C.c_int), ("time", C.c_double), ("location", C.c_double),
                ("situation", C.c_double)]


class TxSite(C.Structure):
    _fields_ = [("lat", C.c_double), ("lon", C.c_double), ("h_agl", C.c_double),
                ("eirp_dbm", C.c_double), ("az", C.c_double), ("bw", C.c_double), ("fb", C.c_double)]


class RxParams(C.Structure):
    _fields_ = [("h_agl", C.c_double), ("net_gain_db", C.c_double)]


_lib.rf_elevation.argtypes = [C.POINTER(Dem), C.c_double, C.c_double]
_lib.rf_elevation.restype = C.c_double
for _f in (_lib.rf_distance, _lib.rf_bearing):
    _f.argtypes = [C.c_double] * 4
    _f.restype = C.c_double
_lib.rf_profile.argtypes = [C.POINTER(Dem), C.c_double, C.c_double, C.c_double, C.c_double, C.c_int, _dp]
_lib.rf_profile.restype = None
_lib.rf_p2p.argtypes = [C.POINTER(ItmParams), C.c_double, C.c_double, _dp, C.c_int, C.c_double, _dp]
_lib.rf_p2p.restype = C.c_int
_lib.rf_coverage.argtypes = [C.POINTER(Dem), C.POINTER(ItmParams), C.POINTER(TxSite), C.POINTER(RxParams),
                             _dp, C.c_int, _dp, C.c_int, C.c_double, C.c_double, C.c_int, _fp]
_lib.rf_coverage.restype = None
_lib.rf_threads.restype = C.c_int

MODES = {1: "line of sight", 2: "diffraction", 3: "troposcatter", -1: "free space (ITM out of range)"}


@dataclass
class Mosaic:
    """Elevation grid in Web Mercator pixel space; keeps the numpy buffer alive."""
    data: np.ndarray       # float32 (h, w)
    px0: float
    py0: float
    zoom: int

    def __post_init__(self):
        self.data = np.ascontiguousarray(self.data, dtype=np.float32)
        h, w = self.data.shape
        self._c = Dem(self.data.ctypes.data_as(_fp), w, h, self.px0, self.py0, self.zoom)

    @property
    def c(self):
        return C.byref(self._c)

    def resolution_m(self, lat):
        return 40075016.686 * math.cos(math.radians(lat)) / (256 * 2 ** self.zoom)


def itm_params(m: dict) -> ItmParams:
    return ItmParams(float(m["freq_mhz"]), int(m.get("climate", 5)), float(m.get("n0", 301)),
                     int(m.get("pol", 1)), float(m.get("epsilon", 15)), float(m.get("sigma", 0.005)),
                     int(m.get("mdvar", 1)), float(m.get("time", 50)), float(m.get("location", 50)),
                     float(m.get("situation", 50)))


def elevation(mos: Mosaic, lat, lon) -> float:
    return _lib.rf_elevation(mos.c, lat, lon)


def distance(lat1, lon1, lat2, lon2) -> float:
    return _lib.rf_distance(lat1, lon1, lat2, lon2)


def bearing(lat1, lon1, lat2, lon2) -> float:
    return _lib.rf_bearing(lat1, lon1, lat2, lon2)


def profile(mos: Mosaic, lat1, lon1, lat2, lon2, n) -> np.ndarray:
    out = np.zeros(n, dtype=np.float64)
    _lib.rf_profile(mos.c, lat1, lon1, lat2, lon2, n, out.ctypes.data_as(_dp))
    return out


def p2p(params: ItmParams, htx, hrx, elev: np.ndarray, dist_m: float) -> dict:
    elev = np.ascontiguousarray(elev, dtype=np.float64)
    out = np.zeros(9, dtype=np.float64)
    rc = _lib.rf_p2p(C.byref(params), htx, hrx, elev.ctypes.data_as(_dp), len(elev), dist_m,
                     out.ctypes.data_as(_dp))
    return {"rc": rc, "loss_db": out[0], "fspl_db": out[1], "mode": int(out[2]),
            "mode_name": MODES.get(int(out[2]), "unknown"), "warnings": int(out[3]),
            "horizon_m": [out[4], out[5]], "horizon_rad": [out[6], out[7]], "delta_h_m": out[8]}


def coverage(mos: Mosaic, params: ItmParams, site: TxSite, rx: RxParams,
             lat_rows: np.ndarray, lon_cols: np.ndarray, radius_m: float,
             step_m: float, max_pts: int = 600) -> np.ndarray:
    lat_rows = np.ascontiguousarray(lat_rows, dtype=np.float64)
    lon_cols = np.ascontiguousarray(lon_cols, dtype=np.float64)
    out = np.empty((len(lat_rows), len(lon_cols)), dtype=np.float32)
    _lib.rf_coverage(mos.c, C.byref(params), C.byref(site), C.byref(rx),
                     lat_rows.ctypes.data_as(_dp), len(lat_rows), lon_cols.ctypes.data_as(_dp), len(lon_cols),
                     radius_m, step_m, max_pts, out.ctypes.data_as(_fp))
    return out


def threads() -> int:
    return _lib.rf_threads()
