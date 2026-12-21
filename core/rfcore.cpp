// rfcore: terrain sampling + Longley-Rice (NTIA ITM) coverage engine.
// Built as a shared library and driven from Python via ctypes.
#include <cmath>
#include <vector>
#include <algorithm>
#include <cstring>
#include "itm.h"

#ifdef _OPENMP
#include <omp.h>
#endif

static const double DEG = M_PI / 180.0;
static const double R_EARTH = 6371008.8;

extern "C" {

// Elevation mosaic in Web Mercator pixel space (Terrarium tiles, 256 px).
struct Dem {
    const float *data;   // h * w, row-major, meters
    int w, h;
    double px0, py0;     // global pixel coordinate of data[0] (top-left corner)
    int zoom;
};

struct ItmParams {
    double freq_mhz;
    int climate;         // 1..7
    double n0;           // surface refractivity, N-units
    int pol;             // 0 horizontal, 1 vertical
    double epsilon;      // ground relative permittivity
    double sigma;        // ground conductivity S/m
    int mdvar;           // mode of variability
    double time, location, situation;  // percentages
};

struct TxSite {
    double lat, lon;
    double h_agl;        // antenna height above ground, m
    double eirp_dbm;     // tx power + gain - feedline loss
    double az;           // antenna azimuth, deg (ignored if bw <= 0)
    double bw;           // horizontal -3 dB beamwidth, deg; <= 0 => omni
    double fb;           // front/back ratio, dB
};

struct RxParams {
    double h_agl;
    double net_gain_db;  // rx antenna gain - rx feedline loss
};

}  // extern "C"

static inline double world_px(int zoom) { return 256.0 * std::ldexp(1.0, zoom); }

static inline void ll_to_px(const Dem &d, double lat, double lon, double &x, double &y) {
    const double W = world_px(d.zoom);
    double s = std::sin(lat * DEG);
    s = std::min(std::max(s, -0.9999), 0.9999);
    x = (lon + 180.0) / 360.0 * W - d.px0;
    y = (0.5 - std::log((1 + s) / (1 - s)) / (4 * M_PI)) * W - d.py0;
}

static inline double dem_sample(const Dem &d, double lat, double lon) {
    double x, y;
    ll_to_px(d, lat, lon, x, y);
    x -= 0.5; y -= 0.5;  // pixel centers
    int x0 = (int)std::floor(x), y0 = (int)std::floor(y);
    double fx = x - x0, fy = y - y0;
    x0 = std::min(std::max(x0, 0), d.w - 2);
    y0 = std::min(std::max(y0, 0), d.h - 2);
    fx = std::min(std::max(fx, 0.0), 1.0);
    fy = std::min(std::max(fy, 0.0), 1.0);
    const float *r0 = d.data + (size_t)y0 * d.w + x0;
    const float *r1 = r0 + d.w;
    double v = (r0[0] * (1 - fx) + r0[1] * fx) * (1 - fy) + (r1[0] * (1 - fx) + r1[1] * fx) * fy;
    return v < 0 ? 0 : v;  // sea surface (Terrarium carries bathymetry)
}

static inline double gc_dist(double lat1, double lon1, double lat2, double lon2) {
    double p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
    double a = std::sin((p2 - p1) / 2), b = std::sin(dl / 2);
    double h = a * a + std::cos(p1) * std::cos(p2) * b * b;
    return 2 * R_EARTH * std::asin(std::min(1.0, std::sqrt(h)));
}

static inline double gc_bearing(double lat1, double lon1, double lat2, double lon2) {
    double p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
    double y = std::sin(dl) * std::cos(p2);
    double x = std::cos(p1) * std::sin(p2) - std::sin(p1) * std::cos(p2) * std::cos(dl);
    double b = std::atan2(y, x) / DEG;
    return b < 0 ? b + 360 : b;
}

// Fill elev[0..n-1] with terrain along the great circle from (lat1,lon1) to (lat2,lon2).
static void fill_profile(const Dem &d, double lat1, double lon1, double lat2, double lon2,
                         int n, double *elev) {
    double p1 = lat1 * DEG, l1 = lon1 * DEG, p2 = lat2 * DEG, l2 = lon2 * DEG;
    double ax = std::cos(p1) * std::cos(l1), ay = std::cos(p1) * std::sin(l1), az = std::sin(p1);
    double bx = std::cos(p2) * std::cos(l2), by = std::cos(p2) * std::sin(l2), bz = std::sin(p2);
    double dot = std::min(1.0, ax * bx + ay * by + az * bz);
    double om = std::acos(dot);
    double so = std::sin(om);
    for (int i = 0; i < n; i++) {
        double t = (n == 1) ? 0 : (double)i / (n - 1);
        double lat, lon;
        if (so < 1e-12) { lat = lat1 + (lat2 - lat1) * t; lon = lon1 + (lon2 - lon1) * t; }
        else {
            double ka = std::sin((1 - t) * om) / so, kb = std::sin(t * om) / so;
            double x = ka * ax + kb * bx, y = ka * ay + kb * by, z = ka * az + kb * bz;
            lat = std::atan2(z, std::sqrt(x * x + y * y)) / DEG;
            lon = std::atan2(y, x) / DEG;
        }
        elev[i] = dem_sample(d, lat, lon);
    }
}

static inline double fspl_db(double f_mhz, double d_m) {
    double dkm = std::max(d_m, 1.0) / 1000.0;
    return 32.45 + 20 * std::log10(f_mhz) + 20 * std::log10(dkm);
}

static inline double pattern_db(const TxSite &s, double bearing) {
    if (s.bw <= 0) return 0;
    double off = std::fabs(std::fmod(bearing - s.az + 540.0, 360.0) - 180.0);
    double att = 12.0 * (off / s.bw) * (off / s.bw);  // 3GPP-style parabolic main lobe
    return -std::min(att, s.fb > 0 ? s.fb : 25.0);
}

// Path loss via ITM with a free-space fallback for paths ITM rejects (very short, etc.).
static double path_loss(const ItmParams &p, double htx, double hrx, double *pfl, double d_m,
                        int *mode_out, long *warn_out) {
    double loss = 0; long warn = 0;
    int rc;
    if (mode_out) {
        IntermediateValues iv; std::memset(&iv, 0, sizeof iv);
        rc = ITM_P2P_TLS_Ex(htx, hrx, pfl, p.climate, p.n0, p.freq_mhz, p.pol, p.epsilon, p.sigma,
                            p.mdvar, p.time, p.location, p.situation, &loss, &warn, &iv);
        *mode_out = iv.mode;
    } else {
        rc = ITM_P2P_TLS(htx, hrx, pfl, p.climate, p.n0, p.freq_mhz, p.pol, p.epsilon, p.sigma,
                         p.mdvar, p.time, p.location, p.situation, &loss, &warn);
    }
    if (warn_out) *warn_out = warn;
    if (rc >= 1000 || !std::isfinite(loss)) {
        if (mode_out) *mode_out = -1;
        return fspl_db(p.freq_mhz, d_m);
    }
    // ITM can return less than free space at very short range; never beat free space.
    return std::max(loss, fspl_db(p.freq_mhz, d_m));
}

extern "C" {

double rf_elevation(const Dem *d, double lat, double lon) { return dem_sample(*d, lat, lon); }

double rf_distance(double lat1, double lon1, double lat2, double lon2) { return gc_dist(lat1, lon1, lat2, lon2); }

double rf_bearing(double lat1, double lon1, double lat2, double lon2) { return gc_bearing(lat1, lon1, lat2, lon2); }

void rf_profile(const Dem *d, double lat1, double lon1, double lat2, double lon2, int n, double *elev) {
    fill_profile(*d, lat1, lon1, lat2, lon2, n, elev);
}

// Point-to-point loss over a supplied elevation profile (n points, evenly spaced over dist_m).
// out[0]=loss dB, out[1]=free-space loss, out[2]=mode (1 LOS, 2 diffraction, 3 troposcatter, -1 fallback),
// out[3]=warnings, out[4..5]=horizon distances m, out[6..7]=horizon angles rad, out[8]=delta_h m
int rf_p2p(const ItmParams *p, double htx, double hrx, const double *elev, int n, double dist_m, double *out) {
    std::vector<double> pfl(n + 2);
    pfl[0] = n - 1; pfl[1] = dist_m / (n - 1);
    std::memcpy(&pfl[2], elev, sizeof(double) * n);
    IntermediateValues iv; std::memset(&iv, 0, sizeof iv);
    double loss = 0; long warn = 0;
    int rc = ITM_P2P_TLS_Ex(htx, hrx, pfl.data(), p->climate, p->n0, p->freq_mhz, p->pol, p->epsilon,
                            p->sigma, p->mdvar, p->time, p->location, p->situation, &loss, &warn, &iv);
    double fs = fspl_db(p->freq_mhz, dist_m);
    if (rc >= 1000 || !std::isfinite(loss)) { out[0] = fs; out[2] = -1; }
    else { out[0] = std::max(loss, fs); out[2] = iv.mode; }
    out[1] = fs; out[3] = (double)warn;
    out[4] = iv.d_hzn__meter[0]; out[5] = iv.d_hzn__meter[1];
    out[6] = iv.theta_hzn[0]; out[7] = iv.theta_hzn[1];
    out[8] = iv.delta_h__meter;
    return rc;
}

// Received signal (dBm) for every cell of a separable lat/lon grid. Cells beyond radius_m get NaN.
// step_m: profile sample spacing; max_pts caps profile length (spacing grows for long paths).
void rf_coverage(const Dem *d, const ItmParams *p, const TxSite *s, const RxParams *rx,
                 const double *lat_rows, int nrows, const double *lon_cols, int ncols,
                 double radius_m, double step_m, int max_pts, float *out) {
#pragma omp parallel
    {
        std::vector<double> pfl(max_pts + 2);
#pragma omp for schedule(dynamic, 4)
        for (int r = 0; r < nrows; r++) {
            for (int c = 0; c < ncols; c++) {
                const double lat = lat_rows[r], lon = lon_cols[c];
                const double dm = gc_dist(s->lat, s->lon, lat, lon);
                float *o = out + (size_t)r * ncols + c;
                if (dm > radius_m) { *o = NAN; continue; }
                double loss;
                if (dm < 2 * step_m) {
                    loss = fspl_db(p->freq_mhz, dm);
                } else {
                    int n = (int)std::ceil(dm / step_m) + 1;
                    n = std::max(3, std::min(n, max_pts));
                    pfl[0] = n - 1; pfl[1] = dm / (n - 1);
                    fill_profile(*d, s->lat, s->lon, lat, lon, n, &pfl[2]);
                    loss = path_loss(*p, s->h_agl, rx->h_agl, pfl.data(), dm, nullptr, nullptr);
                }
                const double brg = gc_bearing(s->lat, s->lon, lat, lon);
                *o = (float)(s->eirp_dbm + pattern_db(*s, brg) - loss + rx->net_gain_db);
            }
        }
    }
}

int rf_threads() {
#ifdef _OPENMP
    return omp_get_max_threads();
#else
    return 1;
#endif
}

}  // extern "C"
