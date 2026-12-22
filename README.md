# PropMap

Self-hosted RF propagation mapping: Longley-Rice coverage maps, repeater and network
planning, and point-to-point path profiles in your browser, in the spirit of VE2DBE's
Radio Mobile Online.

Pin your sites, pick a radio for the study, and run it. PropMap answers the practical
questions: *will a handheld work this repeater from here, how far does a mobile get, does
APRS make it back, what does the coordination contour look like, will this AREDN link
hold at full rate?*

## Features

- **Study types**: signal strength, simplex / base station, repeater, packet / APRS (digipeaters, igates, BBSes, nodes), data link / mesh
  (AREDN, microwave, Wi-Fi) or plain signal strength. Each shows only the settings it needs.
- **TIA TSB-88 coverage criteria**: voice quality (DAQ), faded thresholds from Table A-1 for
  FM, DMR, P25 and NXDN, tile reliability with a lognormal location spread, and handheld antenna
  losses from Table D 4, the same method land mobile engineers use.
- **Plain-language results**: every station type (handheld, handheld indoors, mobile, base, or dish / panel
  / omni / Wi-Fi device) is rated for every mode (FM, digital voice, APRS, packet 1200 /
  9600, or MCS data rates), with reliable and usable range rings on the map and a
  coverage-by-distance table (25 / 50 / 75 / 100 mi).
- **Repeaters**: input/output with each band's standard offsets (10 m, 6 m, 2 m, 1.25 m,
  70 cm, 33 cm, 23 cm, GMRS), duplexer insertion loss, and split-site receivers.
  Talk-out and talk-in are computed separately.
- **Coordination contours**: service (F(50,50)) and interference (F(50,10)) contours, with
  per-band defaults from FCC land-mobile practice (2 m 37 / 19, 70 cm 39 / 21 dBµV/m),
  area and distance.
- **Indoor coverage**: a handheld-indoors station type with ITU-R P.2109 building loss.
- **Networks**: several sites at once; strongest site, site count and overlap maps.
- **Path profiles**: terrain with earth curvature, line of sight, Fresnel zone, ITM and
  free-space loss and a link budget in both directions.
- **Link planner**: every location against every other, or a chosen pair.
- **Best spot finder**: ranks hilltops in an area you draw by how much they'd cover.
- **Compare** two studies (coverage gained and lost), **printable report**, **KMZ** export.
- **Environment**: trees and buildings (ITU-R P.2108) and local noise (ITU-R P.372).
- **Locations and radios**: locations are places (grouped pins, usual antenna height); the
  radio is chosen per study from radio profiles with antenna presets, starter
  templates, Maidenhead grid squares, CSV and Radio Mobile unit-list import, JSON backup.
- **Place search**: address, city, ZIP, grid square or coordinates.
- Imperial or metric display; band presets for amateur bands from 160 m to 1.2 cm, CB,
  FRS, GMRS, MURS, marine, NOAA weather, airband and AREDN / Wi-Fi.

## Requirements and sizing

Linux on x86-64 or 64-bit ARM. Studies use every CPU core; time and memory grow with the number
of **cells** in a study (the radius divided into squares of the chosen resolution), and time also
with the number of sites in it. Measured for a one-site repeater study with four station types:

| | Raspberry Pi 4 (4 cores) | 16 vCPU VM (Xeon E5-2630 v2, 2013) |
|---|---|---|
| Speed | about 190 s per million cells | about 26 s per million cells |
| 300,000 cells (automatic resolution) | about 55 s | about 10 s |
| 4 million cells (e.g. 200 ft out to 35 mi) | about 13 min (the installer caps a Pi at 300,000) | about 1¾ min |

- **CPU**: anything 64-bit works; more cores means shorter studies, close to linearly. A study
  with several sites takes about that many times longer.
- **Memory**: about 350 MB plus 125 MB per million cells while a study runs (300,000 cells ≈
  400 MB, 4 million ≈ 850 MB, 10 million ≈ 1.6 GB). Each study kept in memory for viewing takes
  about 70 MB per million cells; the last 12 are kept (`PROPMAP_MEM_STUDIES`).
- **Disk**: about 150 MB for the program; the terrain cache grows by roughly 200 MB per region
  studied (a ~100 mi area); recent studies (last 8, at most 5 GB) and saved studies take about
  70 MB per million cells each.
- **Network**: terrain is downloaded from AWS Terrain Tiles the first time an area is studied
  (a few hundred MB for a region), then served from the cache. Base maps load in the browser.

Suggested sizes:

| Use | Hardware | `PROPMAP_MAX_CELLS` |
|---|---|---|
| Personal, occasional | Raspberry Pi 4 / 5 (4 GB) or any small VM | 300,000 (the installer's choice on 4 cores or fewer) |
| Club or shared, detailed studies | 8–16 cores, 8–16 GB RAM, 50 GB disk | 4,000,000 (about 2 min at most on 16 cores) |

The cell limit sets the finest resolution for a given radius (about the study's width ÷ √limit),
and the Study tab says before each run what the limit allows and how long it should take.

## Install

PropMap is a small web service: a C++ engine (NTIA's ITM with OpenMP), a Python API and a
browser interface. It runs on Linux on x86-64 or ARM, including a Raspberry Pi 4.

**As a service** (Debian, Ubuntu, Raspberry Pi OS, Fedora, RHEL / Rocky / Alma, openSUSE,
Arch, Alpine):

    git clone --recurse-submodules https://github.com/AI3I/PropMap.git
    cd PropMap
    sudo ./deploy/install.sh

That installs what it needs, builds and checks the engine, and starts PropMap on
`127.0.0.1:8095`. To publish it on a domain with HTTPS in one go, then add the first admin
(PropMap has its own sign-in and accounts):

    sudo ./deploy/install.sh --domain propmap.example.org --email you@example.org
    sudo propmap-user add NAME --admin

**With Docker / Podman:**

    docker compose up -d          # http://localhost:8095

**For development:** `./run.sh` (needs `g++`, `make`, Python 3.10+).

See **[docs/INSTALL.md](docs/INSTALL.md)** for every option, reverse proxies, firewalls,
SELinux, the Raspberry Pi, upgrades, backups and uninstalling.

## Documentation

| | |
|---|---|
| [Installation](docs/INSTALL.md) | installer options, distributions, nginx / HTTPS / login, Docker, Pi, upgrade, backup |
| [User guide](docs/USER_GUIDE.md) | locations, radios, study types, reading the results, repeaters, links, import / export |
| [How the model works](docs/MODEL.md) | Longley-Rice, terrain data, clutter, noise, ratings, coordination, limitations |
| [API](docs/API.md) | the HTTP API behind the interface (interactive docs at `/api/docs`) |
| [Changelog](CHANGELOG.md) | |

## How it's built

| Part | Language | What it does |
|---|---|---|
| `third_party/itm` | C++ | NTIA's Irregular Terrain Model (Longley-Rice) 1.4, unmodified ([NTIA/itm](https://github.com/NTIA/itm), git submodule) |
| `core/rfcore.cpp` | C++ | Coverage engine: a terrain profile and ITM for every map cell, in parallel with OpenMP |
| `src/propmap` | Python | FastAPI service: studies, terrain tiles, rendering, KMZ, SQLite storage |
| `src/propmap/static` | JavaScript | Browser interface on Leaflet |
| `deploy` | sh | installer, uninstaller, systemd and OpenRC services, nginx example |

Terrain comes from [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
(USGS 3DEP in the US, SRTM / GMTED elsewhere), fetched on demand and cached. The engine is
checked against NTIA's published reference results on every install.

## License

AGPL-3.0-or-later. NTIA's ITM code is a work of the US Government and not subject to
copyright in the United States; see `third_party/itm/LICENSE.md`.
