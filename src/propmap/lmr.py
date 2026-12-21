"""Land mobile radio coverage criteria from TIA TSB-88.1-D (Wireless Communications Systems Performance in
Noise and Interference-Limited Situations, Part 1).

- Channel Performance Criterion (CPC) for voice is a Delivered Audio Quality (DAQ) level: 3.0 = "speech
  understandable with slight effort", 3.4 = "repetition only rarely needed", 4.0 = "easily understood"
  (Table 3). Non-public-safety systems normally use DAQ 3.0; federal agencies 3.4.
- Faded Performance Threshold (FPT): the local median signal a receiver in Rayleigh fading needs for the CPC:
      FPT = reference sensitivity - Cs/N + Cf/N(DAQ)                                          (Section 5.2)
  with the static Cs/N at reference sensitivity (12 dB SINAD for analog, 5% BER for digital) and the faded
  Cf/N for the DAQ from Table A-1.
- Tile reliability: the probability that a location in a tile reaches the CPC, from a lognormal spread of
  local medians about the prediction: P = Q(-(margin)/sigma), margin = predicted median - FPT (Section 5.3.4).
  Sigma 5.6 dB where terrain and clutter are known in detail, 8 dB otherwise (Section 5.3.2).
- Area reliability targets (Table D 6): public safety 95%, other LMR 90%; Section 5.6 recommends 97% of the
  area for public safety.
- Portable (handheld) antenna correction relative to a half-wave dipole, head level, including body loss
  (Table D 4).
"""
import math

import numpy as np

# Table A-1 (TSB-88.1-D Annex A): static Cs/N at reference sensitivity, faded Cf/N for DAQ 3.0 / 3.4 / 4.0.
TECH = {
    "fm25": {"name": "Analog FM ±5 kHz (25 kHz)", "cs_n": 4.0, "cf_n": {3.0: 17.0, 3.4: 20.0, 4.0: 27.0}},
    "fm12": {"name": "Analog FM ±2.5 kHz (12.5 kHz)", "cs_n": 7.0, "cf_n": {3.0: 23.0, 3.4: 26.0, 4.0: 33.0}},
    "dmr": {"name": "DMR 2-slot TDMA (AMBE+2)", "cs_n": 5.3, "cf_n": {3.0: 14.3, 3.4: 15.6, 4.0: 19.4}},
    "p25": {"name": "P25 Phase 1 C4FM (IMBE)", "cs_n": 7.6, "cf_n": {3.0: 16.5, 3.4: 17.7, 4.0: 21.2}},
    "nxdn": {"name": "NXDN 9.6 kb/s (AMBE+2)", "cs_n": 7.0, "cf_n": {3.0: 15.5, 3.4: 16.7, 4.0: 19.9}},
}
DAQS = (3.0, 3.4, 4.0)
SIGMAS = (5.6, 6.5, 8.0)
DEFAULT_REF_DBM = -119.0      # 0.25 uV, a typical published 12 dB SINAD / 5% BER reference sensitivity
DEFAULT_DAQ = 3.0
DEFAULT_TARGET = 0.90         # Table D 6, LMR other than public safety
DEFAULT_SIGMA = 8.0           # "initial coordination"; 5.6 dB needs detailed clutter data, which we don't have


def fpt_dbm(tech, ref_dbm, daq):
    """Faded performance threshold (dBm) for a voice technology at a DAQ."""
    t = TECH[tech]
    daq = min(DAQS, key=lambda d: abs(d - float(daq)))
    return float(ref_dbm) - t["cs_n"] + t["cf_n"][daq]


# Table 3 static SINAD equivalent intelligibility at the DAQ midpoints; reference sensitivity is 12 dB SINAD.
STATIC_SINAD = {3.0: 17.0, 3.4: 20.0, 4.0: 25.0}


def static_threshold_dbm(ref_dbm, daq):
    """Signal for a DAQ at a receiver that does NOT fade (fixed outdoor antenna above the clutter).
    Outside TSB-88, which assumes Rayleigh-faded subscriber units: reference sensitivity plus the Table 3
    static SINAD equivalent above 12 dB SINAD, taking SINAD to rise about dB for dB with signal above
    threshold (FM). An approximation, and rougher for digital, whose quality changes over a few dB."""
    daq = min(DAQS, key=lambda d: abs(d - float(daq)))
    return float(ref_dbm) + STATIC_SINAD[daq] - 12.0


def mode_threshold(m, model, fixed=False):
    """The median signal a mode needs (dBm, before local noise): TSB-88 FPT for voice technologies (or the
    static approximation for a fixed station), else the mode's own required_dbm (data modes, which
    TSB-88 gives no criterion for)."""
    if m.get("tech") in TECH:
        ref, daq = m.get("ref_dbm", DEFAULT_REF_DBM), model.get("daq", DEFAULT_DAQ)
        return static_threshold_dbm(ref, daq) if fixed else fpt_dbm(m["tech"], ref, daq)
    return float(m["required_dbm"])


# Table D 4: handheld/portable antenna correction factor (dBd, half-wave dipole reference, head level).
PORTABLE_DBD = ((30, 50, -15.0), (136, 174, -10.0), (220, 222, -10.0), (380, 512, -6.0), (698, 960, -5.0))


def portable_gain_dbi(f_mhz):
    """Handheld antenna gain (dBi) per TSB-88 Table D 4. Between or beyond the table's bands, the nearest
    band's figure (10 m and 6 m use the 30-50 MHz value; 1.25 m the 220 MHz one; 23 cm the 900 MHz one)."""
    f = float(f_mhz)
    best = min(PORTABLE_DBD, key=lambda r: 0 if r[0] <= f <= r[1] else min(abs(math.log(f / r[0])), abs(math.log(f / r[1]))))
    return best[2] + 2.15


def station_gain_dbi(c, f_mhz):
    """A station type's antenna gain: its own figure, or for a handheld left blank, Table D 4."""
    g = c.get("gain_dbi")
    if g is None or g == "":
        return portable_gain_dbi(f_mhz) if c.get("portable") else 0.0
    return float(g)


def tile_reliability(margin_db, sigma_db):
    """P(local median >= threshold) for a lognormal spread with the given sigma: Q(-margin/sigma).
    Works on numpy arrays; -inf margins give 0."""
    z = np.asarray(margin_db, dtype=np.float64) / (float(sigma_db) * math.sqrt(2.0))
    return 0.5 * (1.0 + _erf(z))


def _erf(x):
    # Abramowitz & Stegun 7.1.26 (|error| < 1.5e-7), vectorised; erf(+-inf) = +-1.
    s = np.sign(x)
    a = np.abs(x)
    t = 1.0 / (1.0 + 0.3275911 * a)
    y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * np.exp(-a * a)
    return np.where(np.isfinite(x), s * y, np.sign(x))


def describe():
    return {"tech": {k: {"name": v["name"], "cs_n": v["cs_n"], "cf_n": {str(d): c for d, c in v["cf_n"].items()}} for k, v in TECH.items()},
            "daqs": list(DAQS), "sigmas": list(SIGMAS), "default_ref_dbm": DEFAULT_REF_DBM,
            "default_daq": DEFAULT_DAQ, "default_target": DEFAULT_TARGET, "default_sigma": DEFAULT_SIGMA}
