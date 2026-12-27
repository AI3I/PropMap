# How PropMap calculates coverage

## Propagation: Longley-Rice (ITM)

PropMap uses NTIA's **Irregular Terrain Model** (Longley-Rice) version 1.4, the reference
C++ implementation from [NTIA/itm](https://github.com/NTIA/itm), unmodified. It works in
*point-to-point* mode: for every map cell, PropMap extracts the terrain profile along the
great-circle path from the site to that cell and asks ITM for the path loss.

- Valid from **20 MHz to 20 GHz**. HF below 20 MHz travels mostly by skywave, which ITM does
  not model; those bands are listed but disabled. 10 m and 15 m show ground wave only.
- Inputs from the Settings tab (polarization is on the Study tab): climate, ground (permittivity and conductivity), surface
  refractivity N₀, polarization, variability mode and the time / location / situation
  percentages (50 / 50 / 50 gives median values).
- Loss is never less than free-space loss, and cells closer than two terrain samples use
  free space.
- Every install checks the build against NTIA's published reference results (worst
  deviation 0.005 dB).

The engine (`core/rfcore.cpp`) runs cells in parallel with OpenMP. Study grids are spaced
evenly in Web Mercator so they overlay the map exactly; KMZ exports are resampled.

## Terrain

[AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) in Terrarium format:
USGS 3DEP in the United States (about 10 m at the zoom levels used), SRTM and GMTED
elsewhere. PropMap picks the tile zoom from the study radius (about 15 m cells within
25 km, 60 m out to 200 km) and caches tiles on disk. Elevations are bare earth.

## Antennas

Sites have gain (dBi), feedline loss and optionally a horizontal pattern: azimuth,
beamwidth and front/back ratio, modeled with a 3GPP-style parabolic pattern. Vertical
patterns are not modeled, so high-gain collinears look better close to the tower than
they are; the antenna presets warn where that matters.

## Signal levels

- **Talk-out** (site → station): site EIRP + path gain + the station's antenna gain.
- **Talk-in** (station → site): the station's power and gain over the same path
  (reciprocity), at the repeater's input frequency, into the site's receive antenna, minus
  any duplexer loss. For a **split-site** repeater the path goes to the receive location
  instead, calculated separately with that location's height and antenna.
- **Duplexer** insertion loss is subtracted on both transmit and receive.
- The **S-meter** follows the IARU convention: S9 = −93 dBm, 6 dB per S-unit. µV values
  are across 50 Ω.

## Environment

- **Trees and buildings**: ITU-R P.2108 §3.1 terminal clutter loss at both ends, for the
  chosen clutter type (open, suburban, forest, urban, dense urban) and representative
  clutter heights (10–20 m). An antenna above the clutter has no loss; the terrain model
  then works from the clutter top. P.2108 covers 30 MHz – 3 GHz; frequencies outside that
  use the nearest limit, so losses above 3 GHz are likely understated.
- **Local noise**: ITU-R P.372 median man-made noise for quiet rural, rural, residential
  and city environments, as extra signal needed over a receiver with a 6 dB noise figure.
  It matters most on 6 m and 2 m and little above UHF.

## Coordination contours

Field strength (dBµV/m) for a 0 dBi antenna at the coordination height (30 ft), from the
repeater's ERP after duplexer and feedline losses, terrain only. The **service** contour uses
the level reached 50% of the time, F(50,50); the **interference** contour the level reached
10% of the time, F(50,10), as in land-mobile practice. Both use 50% of locations. Field
strength and power into a 0 dBi antenna relate as
P(dBm) = E(dBµV/m) − 20·log₁₀(f MHz) − 77.2.

Default levels follow the band. The FCC land-mobile values (47 CFR 90.35, 90.187, 90.621,
90.723) are 37 / 19 dBu at 150–174 MHz, 38 dBu at 220 MHz, 39 / 21 dBu at 421–512 MHz and
40 / 22 dBu at 800–900 MHz. They fit `37 + 4.2·log10(f / 155 MHz)` to within half a dB, with
interference 18 dB below service, and PropMap uses that rule for every band:

| Band | Service | Interference |
|---|---|---|
| 10 m | 34 | 16 |
| 6 m | 35 | 17 |
| 2 m | 37 | 19 |
| 1.25 m | 38 | 20 |
| 70 cm | 39 | 21 |
| 33 cm | 40 | 22 |
| 23 cm | 41 | 23 |

10 m, 6 m and 23 cm have no published land-mobile value; their figures are extrapolations.
Where your coordinating body publishes its own levels, enter them in Settings. Councils that
coordinate by distance instead (protected radius, co-channel spacing) can still
use the contours to show overlap.

## Indoor stations

The **Handheld indoors** station type adds building entry loss from ITU-R P.2109 (median,
traditional building, horizontal path): about 14 dB from 10 m to 23 cm. Energy-efficient
buildings with coated glass lose far more (often 25 dB or worse), so treat indoor ranges as a
best case for those.

## Coverage criteria (TIA TSB-88)

Voice coverage follows TIA TSB-88.1-D, the land mobile industry's method for predicting and
verifying coverage.

**Voice quality.** The criterion is a Delivered Audio Quality (DAQ) level (TSB-88 Table 3):

| DAQ | Meaning | Static SINAD equivalent |
|---|---|---|
| 3.0 | Speech understandable with slight effort; occasional repetition | 17 dB |
| 3.4 | Understandable with repetition only rarely needed | 20 dB |
| 4.0 | Speech easily understood; occasional noise | 25 dB |

DAQ 3.0 is the default; TSB-88 notes non-public-safety systems normally use it, and federal
agencies 3.4.

**Faded performance threshold (FPT).** A mobile or handheld sits in local clutter and sees
Rayleigh fading, so it needs more than its bench sensitivity:

    FPT = reference sensitivity − static Cs/N + faded Cf/N(DAQ)

Reference sensitivity is the radio's 12 dB SINAD (analog) or 5% BER (digital) figure; the C/N
values are TSB-88 Table A-1:

| Technology | Static Cs/N | Cf/N DAQ 3.0 | DAQ 3.4 | DAQ 4.0 | FPT at −119 dBm, DAQ 3.0 |
|---|---|---|---|---|---|
| Analog FM ±5 kHz (wide) | 4 | 17 | 20 | 27 | −106 dBm |
| Analog FM ±2.5 kHz (narrow) | 7 | 23 | 26 | 33 | −103 dBm |
| DMR (AMBE+2) | 5.3 | 14.3 | 15.6 | 19.4 | −110 dBm |
| P25 Phase 1 C4FM | 7.6 | 16.5 | 17.7 | 21.2 | −110.1 dBm |
| NXDN 9.6 kb/s | 7.0 | 15.5 | 16.7 | 19.9 | −110.5 dBm |

The default reference sensitivity is −119 dBm (0.25 µV); enter your radio's figure. D-STAR,
System Fusion and M17 are not in TSB-88; DMR is used as the nearest stand-in. Local noise
(ITU-R P.372) raises every threshold.

**Tile reliability.** Real signals scatter around the predicted median with a lognormal spread
σ. Each map cell's tile reliability is the probability that a location there reaches the FPT
(TSB-88 §5.3.4):

    reliability = Φ((predicted median − FPT) / σ)

σ is 8 dB by default (TSB-88's figure without detailed land-cover data; PropMap has terrain but
only a single clutter class), 6.5 dB for urban, 5.6 dB where terrain and clutter are known in
detail. A cell at the threshold is 50%; 90% needs 10.3 dB of margin at σ = 8, 7.2 dB at 5.6.
Keep ITM's time / location / situation at 50% (medians), since σ is applied on top.

**Ranges and maps.**

- **Reliable range**: the first distance at which the average tile reliability falls below the
  target: 90% (TSB-88 Table D 6, LMR), 95% (public safety) or 97% (TSB-88 §5.6).
- **Usable range**: the first distance at which it falls below 50%.
- **Station-type maps** color each cell by tile reliability (≥ 97%, 95–97%, target–95%,
  75%–target, 50–75%).
- **Coverage by distance** is the average tile reliability in each distance band; `share` in
  the API is the average over the whole study area (TSB-88 service area reliability).
- **Scattered spots** is the distance within which 98% of the cells at 50% or better lie.

**Antennas.** A handheld with its gain left blank uses TSB-88 Table D 4 (head level, body
loss included, relative to a half-wave dipole): −10 dBd at 136–174 and 220 MHz, −6 dBd at
380–512 MHz, −5 dBd at 700–960 MHz, −15 dBd at 30–50 MHz. Bands the table doesn't cover use the
nearest row (10 m and 6 m: 30–50 MHz; 23 cm: 900 MHz). A radio on the hip loses 6–11 dB more
(Table D 5). The default mobile is a quarter-wave at roof center, −1 dBd (Table D 3).

**Fixed stations.** TSB-88 assumes subscriber units in Rayleigh fading. A station type marked
**Fixed** (outdoor antenna above the clutter; the default Base) uses a static threshold instead:
reference sensitivity plus the Table 3 static SINAD equivalent above 12 dB SINAD (DAQ 3.0
+5 dB, 3.4 +8 dB, 4.0 +13 dB), so −114 dBm for DAQ 3.0 at −119 dBm sensitivity. This is outside
TSB-88 and an approximation: it takes SINAD to rise about dB for dB with signal above threshold,
which roughly holds for FM and less well for digital. The location spread still applies.

**Data modes** (APRS, packet, MCS rates) have no TSB-88 criterion (§A.2); their thresholds are
estimates, typical receive levels: APRS and 1200 baud packet −110, 9600 baud −104; AREDN-class radios on
10 MHz channels MCS0 −92, MCS2 −88, MCS4 −82, MCS7 −74 dBm. The same tile-reliability statistics
apply.

## Best spot finder

The drawn area is split into blocks about 4 km (2½ mi) on a side, from 3 × 3 up to 10 × 10
(100 blocks) for large areas; the highest terrain point in each block is a candidate. Where
two blocks pick the same ridge across their shared edge (candidates closer than half a block),
only the higher one is kept. Each candidate gets a quick, coarse study, and they're ranked by the share of
the area (within the chosen radius) where the chosen station type and mode would work,
then by average margin. Run a full study on the winner before deciding.

## Limitations

- Bare-earth terrain plus statistical clutter: individual buildings and tree lines are not
  in the data.
- No vertical antenna patterns, no multipath, no tropospheric ducting, no sporadic-E or
  other skip, no rain fade.
- Predictions are statistical medians, not guarantees: expect real coverage to vary by
  several dB either way. Drive tests beat any model.
