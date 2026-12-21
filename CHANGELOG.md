# Changelog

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
