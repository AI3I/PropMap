# PropMap HTTP API

The browser interface uses a small JSON API, which you can call too. A running PropMap
serves interactive documentation at **`/api/docs`** and the OpenAPI schema at
`/api/openapi.json`. Units are metric throughout (metres, km, MHz, W, dBi, dB, dBm).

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
| GET | `/api/compare?a=…&b=…&view=…` | coverage gained / lost between two studies (`compare.png` for the image) |

Views (`mode`): `signal`, `best`, `overlap`, `coord`, or `cm:<station>:<mode>` such as
`cm:handheld:fm`. Optional `min_dbm`, `max_dbm`, `step_db` set the colour scale.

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
`city`), `study_type`, `coord_service_dbu`, `coord_interference_dbu`, `coord_height_m`.

`classes` (station types: `key`, `name`, `power_w`, `gain_dbi`, `height_m`) and `modes`
(`key`, `name`, `required_dbm`, `direction`: `two-way` / `up` / `down`) are optional; the
defaults are handheld / mobile / base and FM / digital voice / APRS / packet.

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
| GET / PUT | `/api/sites` | list locations / create or update one (`id` to update) |
| DELETE | `/api/sites/{id}` | delete a location |
| GET / PUT | `/api/radios` | list radio profiles / create or update one |
| DELETE | `/api/radios/{id}` | delete a radio profile |
| POST | `/api/radios/templates/restore` | re-add deleted starter templates |
| GET / PUT | `/api/settings` | saved default study settings |
| GET | `/api/version` | PropMap version |
