# PropMap

Self-hosted RF propagation mapping: Longley-Rice coverage maps and point-to-point
path profiles on an interactive map, in the spirit of VE2DBE's Radio Mobile Online.

Pin your locations, give them a radio (power, frequency, antenna gain and feedline loss),
tick the ones that transmit, and run a coverage study. Hover the map for the signal from
every site at that spot, or click two points for a terrain profile and link budget.

## Features

- **Coverage studies** for one site or a whole network: signal level (dBm, S-units, µV),
  best server, or how many sites reach each spot. Area covered per site.
- **Path profiles**: terrain with 4/3 earth bulge, line of sight, first Fresnel zone and
  60% F1, ITM and free-space loss, link budget and fade margin in both directions.
- **Pinned locations**, grouped and coloured. Ticked locations transmit; the rest are pins.
  Directional antennas (azimuth, beamwidth, front/back) and per-site radius.
- **Radio profiles**: reusable power + frequency + gain + loss presets.
- **Band presets** for every amateur band from 160 m to 1.2 cm, APRS, CB, FRS, GMRS, MURS,
  marine VHF, NOAA weather radio and airband. Bands outside the model's 20 MHz – 20 GHz
  range are listed but disabled.
- **Imperial or metric** display (imperial by default); data is stored in metric.
- **Import / export**: locations as CSV, full backup as JSON, coverage as KMZ for Google Earth.

## How it works

| Part | Language | What it does |
|---|---|---|
| `third_party/itm` | C++ | NTIA's Irregular Terrain Model (Longley-Rice) 1.4, unmodified ([NTIA/itm](https://github.com/NTIA/itm), git submodule) |
| `core/rfcore.cpp` | C++ | Coverage engine: terrain profile + ITM for every map cell, in parallel with OpenMP |
| `src/propmap` | Python | FastAPI web service, terrain tiles, rendering, KMZ, SQLite storage |
| `src/propmap/static` | JavaScript | Browser interface on Leaflet |

Terrain comes from [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
(USGS 3DEP in the US, SRTM / GMTED elsewhere), fetched on demand and cached on disk.
The build is checked against NTIA's published reference results (`tests/test_itm_reference.py`).

A 1000 × 1000-cell study over a 25-mile radius takes about 6 seconds on 12 cores.

## Quick start (development)

    git clone --recurse-submodules https://github.com/AI3I/PropMap.git
    cd PropMap
    ./run.sh                # http://127.0.0.1:8095

Needs `g++` (with OpenMP), `make` and Python 3.10+. `HOST=0.0.0.0 PORT=8095 ./run.sh`
listens on all interfaces. API documentation is at `/api/docs`.

## Install as a service

    sudo ./deploy/install.sh

This copies the app to `/opt/PropMap`, builds the engine, creates a `propmap` system user,
runs the ITM self-test and starts `propmap.service` on `127.0.0.1:8095`. Saved data and the
terrain cache live in `/var/lib/propmap`. Re-run it to upgrade. Override the listen address
or paths in `/etc/propmap.env` (`PROPMAP_HOST`, `PROPMAP_PORT`, `PROPMAP_DB`,
`PROPMAP_TERRAIN_CACHE`, `PROPMAP_MAX_CELLS`).

### Raspberry Pi

A Pi 4 (64-bit Raspberry Pi OS) runs PropMap; studies are slower than on a desktop. Set
`PROPMAP_MAX_CELLS=300000` in `/etc/propmap.env` so automatic-resolution studies use about
550 × 550 cells, and give the Pi a heatsink or fan: studies keep all four cores busy.

To publish on ports 80/443, put nginx (or any reverse proxy) in front of it:
see `deploy/nginx-propmap.conf.example`.

## CSV format

One row per location. Only `name`, `lat` and `lon` are required; a row whose name matches
an existing location updates it.

    name,group,lat,lon,height_ft,transmit,radio,power_w,freq_mhz,gain_dbi,loss_db,azimuth,beamwidth,front_back_db,radius_mi,color,notes
    Hilltop repeater,Repeaters,40.98600,-79.61200,100,yes,,50,146.94,6,2,,,,,#e6194b,
    Home,Pins,40.90000,-79.50000,25,no,,,,,,,,,,,

Use `height_m` / `radius_km` for metric. `radio` may name an existing radio profile.
Common alternative headers (`Latitude`, `Power (W)`, `Frequency`, …) are recognised.

## Model notes

- ITM is valid from 20 MHz to 20 GHz. HF below 20 MHz is mostly skywave, which this model
  does not cover.
- Terrain is bare earth; trees and buildings are not modelled. Real coverage in wooded or
  built-up areas will be lower than shown.
- The S-meter scale follows IARU Region 1 for VHF and up: S9 = −93 dBm, 6 dB per S-unit.

## License

AGPL-3.0-or-later. NTIA's ITM code is a work of the US Government and not subject to
copyright in the United States; see `third_party/itm/LICENSE.md`.
