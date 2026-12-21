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

## Ratings and ranges

For each station type and mode, a location *works* when the level in the required
direction (both ways means the weaker of the two) reaches the mode's required signal plus
the noise allowance.

- **Reliable range** is the first distance at which fewer than 80% of locations work;
  **usable range** the same at 50%. Neither depends on the study radius.
- **Scattered spots** (in a cell's detail) is the distance within which 98% of the
  locations that work lie: the far hilltops.
- The API still returns a `rating` (share of the study area that works); the interface no
  longer shows it, because it depends on the radius and Auto sizes studies out to the fringe. A "+" means the range reaches the edge of the study.
- **Coverage by distance** gives the share of locations that work within each distance band.

Mode thresholds are typical figures for common radios and can be edited: FM voice −113 dBm
(about 20 dB SINAD), digital voice −117, APRS and 1200 baud packet −110, 9600 baud −104;
data rates for AREDN-class radios on 10 MHz channels: MCS0 −92, MCS2 −88, MCS4 −82,
MCS7 −74 dBm.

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
