# Changelog

## 1.0.0 — 2026-12-21

First stable release.

- Installer for Debian, Ubuntu, Raspberry Pi OS, Fedora, RHEL / Rocky / Alma, openSUSE,
  Arch and Alpine: installs dependencies, builds and self-tests the engine, runs under
  systemd or OpenRC, and can publish behind nginx with Let's Encrypt and a login
  (`--domain`, `--email`, `--auth`). SELinux aware: labels the port as http_port_t and
  restores file labels. Uninstaller included.
- Docker / Podman image and compose file
- Documentation: installation, user guide, model notes, API
- Fetches NTIA ITM automatically when the source has no git submodule
- `/api/version`; `make ARCHFLAGS=` for portable builds

## 0.2.0 — 2026-12-21

- Station types (handheld / mobile / base) × modes (FM, digital voice, APRS, 1200/9600 packet)
  rating grid, with solid/usable range rings as map layers
- Trees & buildings (ITU-R P.2108) and local noise (ITU-R P.372) settings
- Link planner: every location against every other, fade margin both ways
- Compare two studies: coverage gained and lost
- Best spot finder: ranks hilltops in a drawn area by coverage
- Printable report (print or save as PDF)
- "Run coverage" from a location's popup; "Clear path" for path profiles
- Starter radio profiles are now templates, kept apart from your own radios;
  saving a template makes your own copy, and backups contain only your own radios
- Repeater radio profiles: output/input frequency with each band's standard offsets
  (10 m, 6 m, 2 m, 1.25 m, 70 cm, 33 cm, 23 cm, GMRS), duplexer insertion loss, and
  split-site receive locations; talk-in is computed to the receiver at the input frequency
- Antenna presets (ground planes, folded dipole arrays, collinears, Yagis, corner reflector, dish)
- Repeater coordination contours (service / interference, dBµV/m, default 39 / 19)
- Radius quick picks (25 / 50 / 75 / 100 mi), coverage by distance band, and a prompt to
  widen the study when coverage reaches its edge
- "Run coverage" in the Study tab, with a note when settings changed since the last study
- Maidenhead grid squares: list, popups, editor (type one to place a pin), map overlay, CSV
- Radio Mobile unit-list import; locations sorted by group and name
- Study type picks what a study is for: repeater (users + coordination contours),
  simplex / base, APRS / packet node, data link / mesh (AREDN, microwave, Wi-Fi), or
  signal strength only; the Study tab shows only the sections that type needs
- Data link / mesh: dish, panel, omni and Wi-Fi device stations rated by MCS rate tiers;
  AREDN / Wi-Fi band presets (900 MHz, 2.4 GHz, 5.8 GHz) and node templates
- Links tab: point-to-point check between two chosen locations, both ways
- Bands default to each band's simplex calling frequency; 9 cm removed
- APRS 1200 defaults to both ways
- `PROPMAP_MAX_CELLS` caps study size on slow hardware (e.g. a Raspberry Pi 4)

## 0.1.0 — 2026-12-21

First release.

- Longley-Rice (NTIA ITM 1.4) area coverage, computed per map cell in C++ with OpenMP
- Multi-site studies: signal level, best server and overlap views; area per site
- Path profiles: terrain with 4/3 earth bulge, line of sight, first Fresnel zone,
  ITM and free-space loss, link budget and margin both ways
- Pinned locations (tick to transmit) and reusable radio profiles (power, frequency, gain, loss)
- Band presets: amateur 160 m – 1.2 cm, CB, FRS, GMRS, MURS, marine, NOAA weather, airband
- Imperial / metric units (imperial default)
- CSV import/export of locations, JSON full backup, KMZ export for Google Earth
- Terrain from AWS Terrain Tiles, cached on disk
