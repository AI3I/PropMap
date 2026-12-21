"""Local environment corrections: clutter (trees, buildings) and man-made noise.

Clutter: ITU-R P.2108 section 3.1, "height gain terminal correction model". The terrain
model is run with the terminal raised to the representative clutter height R; the loss
of getting from there down through the clutter to the real antenna height is then added.
Valid 30 MHz - 3 GHz (frequency is clamped to that range outside it).

Noise: ITU-R P.372 median man-made noise, Fam = c - d*log10(f MHz), valid 0.3 - 250 MHz
(extrapolated above). It is turned into the extra signal a receiver needs, relative to a
typical radio's own noise figure, which is what the modes' "needs" levels assume.
"""
import math

# key: (label, R representative clutter height m, model)  — model "kh2" or "diff" per P.2108 Table 1
CLUTTER = {
    "none": ("Bare earth (no clutter)", 0.0, None),
    "open": ("Open / rural", 10.0, "kh2"),
    "suburban": ("Suburban", 10.0, "diff"),
    "forest": ("Wooded / forest", 15.0, "diff"),
    "urban": ("Urban", 15.0, "diff"),
    "dense": ("Dense urban", 20.0, "diff"),
}
STREET_WIDTH_M = 27.0

# key: (label, c, d)  — P.372 Table 2; "none" = receiver noise only
NOISE = {
    "none": ("Receiver noise only", None, None),
    "quiet": ("Quiet rural", 53.6, 28.6),
    "rural": ("Rural", 67.2, 27.7),
    "residential": ("Residential / suburban", 72.5, 27.7),
    "city": ("City / business", 76.8, 27.7),
}
RX_NOISE_FIGURE_DB = 6.0   # typical handheld / mobile receiver


def clutter_height(kind):
    return CLUTTER.get(kind or "none", CLUTTER["none"])[1]


def itm_height(h, kind):
    """Height to give the terrain model: the antenna, or the top of the clutter if higher."""
    return max(float(h), clutter_height(kind))


def clutter_loss_db(f_mhz, h, kind):
    """Loss from the clutter top down to an antenna at h meters (0 if the antenna is above it)."""
    _, R, model = CLUTTER.get(kind or "none", CLUTTER["none"])
    h = float(h)
    if not model or h >= R:
        return 0.0
    f = min(max(float(f_mhz), 30.0), 3000.0) / 1000.0  # GHz, P.2108 validity
    if model == "kh2":
        k_h2 = 21.8 + 6.2 * math.log10(f)
        return -k_h2 * math.log10(h / R)
    dh = R - h
    theta = math.degrees(math.atan(dh / STREET_WIDTH_M))
    nu = 0.342 * math.sqrt(f) * math.sqrt(dh * theta)
    j = 6.9 + 20 * math.log10(math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1) if nu > -0.78 else 0.0
    return max(j - 6.03, 0.0)


def noise_penalty_db(f_mhz, kind):
    """Extra signal needed because of man-made noise, over a receiver with RX_NOISE_FIGURE_DB."""
    _, c, d = NOISE.get(kind or "none", NOISE["none"])
    if c is None:
        return 0.0
    fam = c - d * math.log10(max(float(f_mhz), 0.3))
    fa = 10 ** (fam / 10)
    fr = 10 ** (RX_NOISE_FIGURE_DB / 10)
    return max(10 * math.log10((fa + fr - 1) / fr), 0.0)


def building_loss_db(f_mhz):
    """Building entry loss, ITU-R P.2109 median for a traditional (not thermally efficient) building,
    horizontal path. About 14 dB from VHF to 23 cm."""
    lf = math.log10(min(max(float(f_mhz), 80.0), 100000.0) / 1000.0)
    mu1 = 12.64 + 3.72 * lf + 0.96 * lf * lf      # r + s log f + t (log f)^2, elevation 0
    mu2 = 9.1 - 3.0 * lf                          # w + x log f
    return 10 * math.log10(10 ** (mu1 / 10) + 10 ** (mu2 / 10) + 10 ** (-3.0 / 10))


# Repeater coordination contours. FCC land-mobile values (47 CFR 90.35/90.187/90.621/90.723):
# 150-174 MHz 37 / 19 dBu, 220 MHz 38, 421-512 MHz 39 / 21, 800-900 MHz 40 / 22; service at F(50,50),
# interference at F(50,10). They follow 37 + 4.2 log10(f / 155 MHz) to within half a dB, with the
# interference contour 18 dB below service, so the same rule fills in the amateur bands they don't
# cover (10 m, 6 m, 23 cm).
def coord_levels(f_mhz):
    svc = round(37 + 4.2 * math.log10(max(float(f_mhz), 20.0) / 155.0))
    return float(svc), float(svc - 18)


def describe():
    return {"clutter": {k: {"label": v[0], "height_m": v[1]} for k, v in CLUTTER.items()},
            "noise": {k: {"label": v[0]} for k, v in NOISE.items()}}
