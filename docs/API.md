# PropMap HTTP API

The browser interface uses a small JSON API, which you can call too. A running PropMap
serves interactive documentation at **`/api/docs`** and the OpenAPI schema at
`/api/openapi.json`. Units are metric throughout (meters, km, MHz, W, dBi, dB, dBm).

If PropMap is published behind a login, send the same credentials (`curl -u user:pass`).

## Studies

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/coverage` | run a coverage study; returns its summary and `id` |
| GET | `/api/coverage/{id}` | summary plus site details, model and receiver (used by the report) |
| GET | `/api/coverage/{id}.png?mode=…` | the overlay image for a view |
| GET | `/api/coverage/{id}/legend?mode=…` | legend entries for a view |
| GET | `/api/coverage/{id}.kmz?mode=…` | Google Earth overlay |
| GET | `/api/coverage/{id}/at?lat=…&lon=…` | levels from each site and per-mode results at a point |
| | | `.png`, `/legend` and `.kmz` also take `hide=2,5`: legend entries (by position) left off the image |
| GET | `/api/coverage/{id}/contours?cls=…&mode=…` | coverage outlines for one station type × mode: `{reliable, usable}`, each a list of `[lat, lon]` polylines |
| GET | `/api/compare?a=…&b=…&view=…` | coverage gained / lost between two studies (`compare.png` for the image) |

Views (`mode`): `signal`, `best`, `overlap`, `coord`, or `cm:<station>:<mode>` such as
`cm:handheld:fm`. Optional `min_dbm`, `max_dbm`, `step_db` set the color scale.

Studies are held in memory (the most recent 24) and are lost on restart.

Example:

```sh
curl -s -X POST http://127.0.0.1:8095/api/coverage -H 'Content-Type: application/json' -d '{
  "sites": [{"name": "Hilltop", "lat": 40.905, "lon": -79.61, "height_m": 20,
             "power_w": 50, "gain_dbi": 8.1, "loss_db": 2, "freq_mhz": 146.94,
             "duplex": true, "input_mhz": 146.34, "duplexer_db": 1.3}],
  "radius_km": 40,
  "model": {"freq_mhz": 146.94, "study_type": "repeater", "clutter": "suburban", "noise": "rural"}
}'
```

Site fields: `name`, `lat`, `lon`, `height_m` (required); `power_w`, `gain_dbi`, `loss_db`,
`freq_mhz`, `az`, `bw`, `fb`, `radius_km`, `color`; repeaters add `duplex`, `input_mhz`,
`duplexer_db` and optionally `rx_site` (`lat`, `lon`, `height_m`, `gain_dbi`, `loss_db`).

`model` fields: `freq_mhz`, `climate` (1–7), `n0`, `pol` (0 horizontal, 1 vertical),
`epsilon`, `sigma`, `mdvar`, `time`, `location`, `situation`, `clutter` (`none`, `open`,
`suburban`, `forest`, `urban`, `dense`), `noise` (`none`, `quiet`, `rural`, `residential`,
`city`), `study_type`, `coord_service_dbu`, `coord_interference_dbu` (omit or `null` for the
band's default), `coord_height_m`.

`classes` (station types: `key`, `name`, `power_w`, `gain_dbi`, `height_m`, and `indoor: true`
for building entry loss, optionally with your own `building_db`) and `modes`
(`key`, `name`, `direction`: `two-way` / `up` / `down`, and either `tech` (`fm25`, `fm12`, `dmr`,
`p25`, `nxdn`) with `ref_dbm` for a TSB-88 voice threshold, or `required_dbm` for a data mode) are
optional; the defaults are handheld / mobile / base and FM / digital voice / APRS / packet. A
station type with `portable: true` and no `gain_dbi` uses the TSB-88 handheld antenna figure;
`fixed: true` uses the static (non-fading) voice threshold.

TSB-88 criteria in `model`: `daq` (3.0, 3.4, 4.0), `rel_target` (0.90 / 0.95 / 0.97) and
`loc_sigma_db` (5.6, 6.5, 8). Each matrix entry returns `share` (average tile reliability over
the study area), `solid_km` (reliable range), `usable_km` (50%) and `need_dbm` (the threshold
used, noise included). `GET /api/lmr` lists the Table A-1 figures.

`"auto_radius": true` ignores `radius_km` and sizes the study to the coverage: a coarse
look out to 300 / 240 / 160 / 100 km (below 100 MHz / 500 MHz / 1.5 GHz / above), then the
farthest distance where any station type × mode still works at 1 location in 10, plus 10%,
rounded up to 5 mi (or 5 km with `"units": "metric"`). The response then carries
`auto_radius`: `probe_km`, `reach_km`, `beyond` (coverage may go past the probe) and
`probe_s`.

## Paths and links

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/profile` | terrain profile and link budget between `a` and `b` |
| POST | `/api/links` | every pair among `sites`, with margins against `required_dbm` |
| POST | `/api/bestspot` | rank candidate sites in `bounds` |
| GET | `/api/elevation?lat=…&lon=…` | ground elevation |
| GET | `/api/environment?freq_mhz=…&heights=…` | clutter loss and noise penalty tables |

## Saved data

| Method | Path | Purpose |
|---|---|---|
| GET / PUT | `/api/sites` | list locations / create or update one (`id` to update). Locations are places: `name`, `group`, `color`, `lat`, `lon`, `notes`, `height_m` (usual antenna height); radio fields are dropped. Lists your own plus everyone's shared ones, with `shared`, `mine`, `owner_name`; send `shared: true` to share (Site Managers and administrators; a plain user sees only their own, and only Site Managers and administrators change shared ones) |
| DELETE | `/api/sites/{id}` | delete a location (a shared one: Site Managers and administrators only) |
| GET | `/api/coord-levels?f=146.94` | band default coordination levels and indoor building loss at a frequency |
| GET / PUT | `/api/radios` | list radio profiles / create or update one |
| DELETE | `/api/radios/{id}` | delete a radio profile |
| POST | `/api/radios/templates/restore` | re-add deleted starter templates |
| GET / PUT | `/api/settings` | your saved default study settings |
| POST | `/api/login` | `{username, password}` → sets the session cookie (every other call except `/api/version` needs it) |
| POST | `/api/logout` | ends the session |
| GET | `/api/me` | the signed-in user |
| PUT | `/api/me/password` | `{current, new}` |
| PUT | `/api/me/profile` | `{name, callsign, email}`: your own; blank clears one, left out keeps it |
| POST | `/api/reset/request` | `{login}` (name or email): emails a reset link if it matches; same answer either way; 503 when email isn't set up |
| POST | `/api/reset/check` | `{token}` → `{username}` if the link is still good |
| POST | `/api/reset/confirm` | `{token, password}`: sets the password, signs in |
| GET / POST | `/api/users` | administrators: list users / add one `{username, password, role}` (role: `user`, `power`, `manager` or `admin`) |
| POST | `/api/users/{id}/act` | administrators: act as that user in this session (`/api/me` then shows them, with `acting_by`) |
| POST | `/api/act/stop` | stop acting as another user |
| PUT / DELETE | `/api/users/{id}` | administrators: change `{username, password, name, callsign, email, role, disabled}` / delete a user and their data |
| GET / POST | `/api/saved` | your saved studies / save one `{study_id, name}` |
| PUT / DELETE | `/api/saved/{id}` | rename `{name}` / delete |
| POST | `/api/saved/{id}/open` | load a saved study; answers like `POST /api/coverage` |
| GET | `/api/version` | PropMap version |

## Place search

`GET /api/geocode?q=Kittanning, PA` returns up to six matches:
`[{"name", "lat", "lon", "kind", "bbox": [south, west, north, east]}]`. Lookups go to
OpenStreetMap Nominatim (or `PROPMAP_GEOCODER`), are cached, and are spaced at least a second
apart. A 502 means the geocoder could not be reached.
