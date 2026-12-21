# How PropMap calculates coverage

## Propagation: Longley-Rice (ITM)

PropMap uses NTIA's **Irregular Terrain Model** (Longley-Rice) version 1.4, the reference
C++ implementation from [NTIA/itm](https://github.com/NTIA/itm), unmodified. It works in
*point-to-point* mode: for every map cell, PropMap extracts the terrain profile along the
great-circle path from the site to that cell and asks ITM for the path loss.

- Valid from **20 MHz to 20 GHz**. HF below 20 MHz travels mostly by skywave, which ITM does
  not model; those bands are listed but disabled. 10 m and 15 m show ground wave only.
- Inputs from the Study tab: climate, ground (permittivity and conductivity), surface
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
beamwidth and front/back ratio, modelled with a 3GPP-style parabolic pattern. Vertical
patterns are not modelled, so high-gain collinears look better close to the tower than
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

## Ratings and ranges

For each station type and mode, a location *works* when the level in the required
direction (both ways means the weaker of the two) reaches the mode's required signal plus
the noise allowance.

- **Rating** is the share of the study area that works: Excellent ≥ 80%, Good ≥ 60%,
  Fair ≥ 35%, Limited ≥ 10%, otherwise Very limited. It depends on the radius: the same
  repeater rates lower in a 100 mi study than in a 25 mi one.
- **Solid range** is the first distance at which fewer than 80% of locations work;
  **usable range** the same at 50%. A "+" means the range reaches the edge of the study.
- **Coverage by distance** gives the share of locations that work within each distance band.

Mode thresholds are typical figures for common radios and can be edited: FM voice −113 dBm
(about 20 dB SINAD), digital voice −117, APRS and 1200 baud packet −110, 9600 baud −104;
data rates for AREDN-class radios on 10 MHz channels: MCS0 −92, MCS2 −88, MCS4 −82,
MCS7 −74 dBm.

## Coordination contours

Field strength for a 0 dBi antenna at the coordination height (default 30 ft / 9.1 m),
from the repeater's ERP after feedline and duplexer losses, terrain only (no clutter), at
the study's reliability percentages (50 / 50 by default, like F(50,50) curves). Field
strength in dBµV/m and power into a 0 dBi antenna relate as
P(dBm) = E(dBµV/m) − 20·log₁₀(f MHz) − 77.2. Defaults: service 39 dBµV/m, interference
19 dBµV/m; use your coordinating body's figures.

## Best spot finder

The drawn area is split into a 6 × 6 grid; the highest terrain point in each block is a
candidate. Each candidate gets a quick, coarse study, and they're ranked by the share of
the area (within the chosen radius) where the chosen station type and mode would work,
then by average margin. Run a full study on the winner before deciding.

## Limitations

- Bare-earth terrain plus statistical clutter: individual buildings and tree lines are not
  in the data.
- No vertical antenna patterns, no multipath, no tropospheric ducting, no sporadic-E or
  other skip, no rain fade.
- Predictions are statistical medians, not guarantees: expect real coverage to vary by
  several dB either way. Drive tests beat any model.
