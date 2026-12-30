# Changelog

## 1.4.0 — 2026-12-30

- **Impersonate a user**: administrators can use PropMap as another user (Manage users → *Impersonate*) to set
  up their locations, settings and studies; the account button turns orange until *Back to my
  account*. Starts and stops are logged.
- **Roles**: User, **Power User**, **Site Manager** and Administrator. Shared locations are seen by
  Power Users, Site Managers and administrators only; only Site Managers and administrators
  share, unshare, edit or delete them (before, every user saw and could edit them); only
  administrators manage users. Pick the role in Manage users, or `propmap-user role NAME
  user|power|manager|admin`; existing non-administrators start as Users.
- Shared locations get their own **Shared locations** section on the Sites tab, apart from My
  locations, with a Hide / Show button (list and map pins; remembered); the study-site picker
  groups them separately.
- Resolution has in-between steps: 150, 300 and 750 ft join 100, 200, 500, 1000 ft and ¼ mi, so
  there's a middle ground between a long 200 ft run and a quick 500 ft one.
- The time estimate under Resolution changes with the cell size. With Auto radius it uses the reach
  of the last auto-sized run of the same site, or shows a range before the first; estimates include
  a 12% margin.
- Radios have their own **Radios** tab (My radios and the templates); Sites is now locations only.
- **✕ Clear** in the header takes the coverage, outlines, path profile, best spot and search pins off
  the map without reloading; locations, study sites and settings stay.
- More antenna presets, grouped in the menu: long handheld whip, half-wave and dual-band mobile
  whips, J-pole / Slim Jim, discone, dual-band base verticals (gain by band), halo and Big Wheel
  (horizontal), 7- and 11-element Yagis, Moxon, 2- and 4-element quads, log-periodic, 90° and
  120° panels, and 60°, 90° and 120° microwave sectors.
- The built-in default resolution is now 300 ft (was 200 ft); a default you saved in Settings stays.
- Manage users is wider, so names, addresses and dates no longer wrap.

## 1.3.0 — 2026-12-27

- **Password reset by email**: "Forgot your password?" on the sign-in page emails a one-hour,
  single-use link, through an SMTP server set in `/etc/propmap.env`. Users set their address under
  the account menu → Profile; administrators in Manage users; `propmap-user email NAME ADDRESS`
  from the shell.
  `/etc/propmap.env` is now readable by root only.
- **Shared locations**: tick *Shared* on a location and every user sees and can edit it; only its
  owner or an administrator can unshare or delete it. A deleted user's shared locations pass to the
  administrator.
- Coverage outlines start off for a new study (lines you switch on stay on).
- Other locations are simply on or off (Settings → Map defaults, the Layers menu, Results); a
  study no longer hides them.
- Link planner: no locations are picked until you choose them.
- **Station types and TSB-88 criteria per study, defaults per band.** The Study tab has *Station types*
  and *Coverage criteria* for this study; Settings has *Station defaults by band* and the default
  criteria. Changing a study's band brings that band's station values along (built-in: typical
  radios per band, e.g. 25 W mobiles on 1.25 m, 1 W handhelds on 23 cm); **↺ Band defaults**
  restores them. Station types saved before become the defaults for their band.
- **✎ Edit** button on each row of the Sites list.
- **＋ Location** on the Sites list: type a place's coordinates (or grid square). Pasting a
  coordinate pair, decimal or degrees/minutes/seconds, into Latitude fills both boxes.
- Coordinates also shown in degrees/minutes/seconds, and in **NAD83** (the FCC's and coordinators'
  datum, converted from GPS/WGS84 with NGS parameters; about 2 m apart) in the location editor,
  pin popups and the locations CSV.
- **Plus Codes** (Open Location Code) for every location: shown in the editor, popups, search
  results and CSV; search and the Latitude box accept full codes, short codes near the map view,
  or a short code with a place name. Computed locally from the open spec.
- **Settings → Units:** distance and height (imperial or metric), power (W or dBm), antenna gain
  (dBi or dBd), coordinates (decimal or degrees/minutes/seconds) and datum (WGS84 or NAD83). Forms
  take the chosen units (or a value typed with its unit: "47 dBm", "0 dBd") and text shows them
  first with the other in parentheses ("98 ft (30 m)", "50 W (47 dBm)"). Saved with your account;
  the header toggle is gone. Stored values don't change.
- Handheld antenna gain starts at the band's TSB-88 figure (−7.85 dBi on 2 m, −3.85 dBi on 70 cm)
  instead of a gray "TSB-88" placeholder.
- Data-mode thresholds are labeled as estimates (TSB-88 has none for data).
- Side-panel hints moved into **?** buttons beside their headings (hover or tap to read),
  including the live ones (clutter and noise losses, band notes, coordination contour levels,
  receiver threshold, link assumptions, display mode), which always show the current figures;
  the panel is a little wider.
- Printable report: the map frames where coverage is usable (not the whole study square, which an
  Auto radius makes far larger), at finer zoom steps; the page is as wide on screen as on paper,
  so printing keeps the map centered with its base map drawn; site names
  moved from labels over the coverage to a key under the map (numbered dots for several sites).
- Printable report: coverage outlines can be switched on per station type × mode (reliable / usable),
  starting with those on in PropMap, with a key on the printout; it uses PropMap's base map
  (topographic, streets, satellite) and place-names setting, and can change both. The switches
  don't print.
- Import CSV / JSON styled like the other buttons.
- **Plain** base map (Esri Light Gray Canvas): pale land and faint roads, no forests or shading, so
  a study stands out; town names and county lines come from the place-names layer. In the Layers
  menu, Settings → Map defaults and the printable report. Base maps are listed Plain, Streets,
  Topographic, Satellite everywhere.
- Printable report: Letter / A4 / Legal and Portrait / Landscape (landscape gives page 1 to the
  map, full width and height, keys in a strip under it, or beside it on Legal; sets the print orientation; remembered). Printouts are
  tighter (smaller type and spacing, settings in three columns): two pages either way. The
  Summary is folded into one *Coverage by station type* table, each station type's power, gain
  and height in its column heading, instead of repeating the same ranges twice.
- Printable report: legend color bands, site dots and the outline key print in color (browsers
  leave backgrounds out of printouts unless asked).
- Map hover readout shows the ground elevation after the grid square once the pointer rests.
- Pages ask for their scripts and stylesheets by version, so a browser never keeps stale copies
  after an update; the printable report opens at /report.
- Every action button is colored: blue filled for the main action, blue outline for the rest
  (including Cancel, Close and the Auto toggles), red for delete.
- New accounts start with 10 example locations to try: six mountaintops (Everest, Denali, Whitney,
  Pikes Peak, Mitchell, Washington) and four skyscrapers with the antenna at the roof (Burj
  Khalifa, Empire State, Willis Tower, CN Tower). Added once; delete them like any location.
- "Administrator" instead of "admin" throughout.
- Auto radius / resolution hide the slider (nothing looks picked) and say what Auto does; **↺ Use
  defaults** on the Study tab puts both back to Settings → Study defaults.
- Consistent numbers: levels, losses, gains and power show at most one decimal (−113 dBm,
  −71.5 dBm, 2.5 W); distances one decimal, radii whole. Model percentages labeled "(%)".
- Buttons: blue for each panel's main action, blue outline for other actions (Save study,
  Download KMZ, Printable report, Save as defaults…), red for delete.
- **Settings → Map defaults**: base map (Topographic / Streets / Satellite), place names, other
  locations during a study and grid squares. **Study defaults**: where the Radius and Resolution
  sliders start. Moving a slider now changes only the next study, not your saved defaults.
- Users have a **name and callsign** (account menu → Profile; Manage users; `propmap-user name` /
  `callsign`). Shared locations show the owner's callsign. `PUT /api/me/email` became
  `PUT /api/me/profile`.
- Raspberry Pi is no longer a target: the installer's 300,000-cell cap for small machines and the
  Pi notes are gone. The default cell limit is now 4 million (it was 1.5 million).
- The Run / Re-run coverage buttons turn orange when settings have changed since the study (no
  extra note). Cells default to 200 ft until you pick a size.
- A study's map and legend are fetched again if the server is briefly unreachable (a restart right
  as a study finished left the map blank).

## 1.2.0 — 2026-12-21

- **Accounts**: a sign-in page, users with their own locations, settings and saved studies, and
  an admin user manager (add, edit, disable, delete; the last admin can't be removed). Passwords
  are scrypt hashes; sessions last 30 days. `propmap-user` manages accounts from the shell. An old
  nginx htpasswd login can be imported once, keeping its passwords.
- **Saved studies**: ☆ Save study keeps a study (map and results) under a name; open, rename and
  delete them from the Study tab or the account menu.
- Pins no longer move when dragged by accident: **✥ Move pin** in a pin's popup unlocks one.
- A **▤ Layers** button in the header opens the map's layer list.
- **Links: a radio per location.** Pick each location's radio in the Links tab (remembered in the
  browser; unset ones use the Study tab's radio). Each direction is worked out with the
  transmitting radio's power, gain, loss and frequency and the receiving radio's gain and loss;
  results list the radio and antenna height at each end.
- Show path profile (Links) no longer gets stuck on "Now click the other end" when the two
  ends are close together on screen.
- Radio templates are sorted by band (lowest first) under band headings, then handheld → mobile →
  base / node → repeater.
- Range rings are now **coverage outlines**: traced around where coverage really reaches the
  reliable target (solid) and 50% (dashed), following the terrain instead of a circle at an
  average distance. Every station type × mode has its own color, and every line (reliable or
  usable) has its own switch, in the Results tab and in the Layers menu.
- Click a band in the legend to hide it on the map (and in the KMZ export).
- README: requirements and sizing (CPU, memory, disk, network), from measurements on a Pi 4 and a
  16-core VM. Studies held in memory now default to 12 (`PROPMAP_MEM_STUDIES`) and the disk
  budget for recent studies to 5 GB.
- Bands can follow the S-meter (IARU: S1 … S9 by 6 dB, then S9+10 … S9+40) as well as 3/6/10 dB.
- The Resolution control says when the server's cell limit will coarsen the cells at the chosen
  radius, and the radius that allows the cell size picked; a run that comes out coarser says so.
- Place names (Esri labels-only reference tiles) are drawn above the coverage map, so towns stay
  readable at any opacity; toggle "Place names above coverage" in the layer menu.
- Outlines have a dark halo and white casing and a palette that avoids the topographic map's
  greens, yellows and browns.
- The hover readout follows the cursor (clear of the scale bar), works over pins and outlines,
  and no longer shows a stale answer for a spot the cursor has left.
- Pins for locations that are not in the study are hidden while a study is on the map; the
  "Show other locations" checkbox in Results (or the layer menu) brings them back, and is remembered.
- Recent studies (the last 8) are saved to disk next to the database, so a restart or update
  no longer drops the map a browser is showing.
- When the server no longer has the study shown (studies live in memory, so a restart or
  update drops them), the page says so and asks for a re-run instead of silently showing the
  range rings with no coverage map.

## 1.1.1 — 2026-12-21

- Voice coverage now follows **TIA TSB-88.1-D**, the land mobile industry method, instead of
  PropMap's own thresholds:
  - each voice mode has a technology (wide / narrow FM, DMR, P25, NXDN) and your radio's
    reference sensitivity; the signal needed is the faded performance threshold
    (sensitivity − static Cs/N + faded Cf/N, Table A-1) for the chosen voice quality, DAQ 3.0 by
    default (wide FM at −119 dBm sensitivity: −106 dBm);
  - every map cell gets a tile reliability (chance a location there reaches it, lognormal
    σ = 8 dB by default); reliable range = average ≥ 90% (LMR; 95% / 97% for public safety),
    usable = ≥ 50%; station-type maps are colored by tile reliability;
  - handhelds default to TSB-88 Table D 4 antenna figures (−10 dBd on 2 m, −6 dBd on 70 cm, body
    loss included) instead of a flat −2 dBi; the mobile to a roof-center quarter-wave (−1 dBd);
  - Settings → Coverage criteria picks DAQ, reliability target and location spread.
  The short-lived FM "usable at −119 dBm" setting is replaced by this.
- Station types can be marked **Fixed** (outdoor antenna above the clutter; Base by default):
  voice then uses a static threshold, sensitivity + the TSB-88 Table 3 SINAD equivalent above
  12 dB SINAD (−114 dBm for DAQ 3.0 at −119 dBm), since such antennas don't see mobile fading.
  Outside TSB-88 and labelled as an approximation.
- S-units are marked "(IARU)" (S9 = −93 dBm): radios' FM meters read differently.
- Path profiles no longer call a terrain-blocked path "line of sight" (ITM's name for its
  smooth-earth regime); it reads "diffraction over terrain (path blocked)".
- Best spot: clicking **⌖ Best spot** again clears the previous area and markers and starts
  over (its prompt was being erased, so it looked stuck); a **Clear** button does the same
  without starting a new search.
- Best spot: the search area is drawn as a hot-pink dashed outline on a white casing (it was a
  thin black dotted line); the dialog is now a panel docked at the right, so the area and
  numbered markers stay visible; after a search its button reads **Search again**; clicking a
  result row zooms to that spot and opens it.
- Best spot scales with the area: blocks of about 2½ mi (3 × 3 to 10 × 10) instead of a fixed
  6 × 6, and near-duplicate candidates on a shared ridge are dropped.
- Locations take their group's color by default (in the editor and on CSV import), and the
  editor can recolor a whole group.
- Location color is picked from a 64-swatch palette (15 hues in four tones plus grays), a row
  of the colors your groups already use, or **Custom…** for any color.
- American spelling throughout (color, meters, center, modeled…). CSV import still accepts a
  `colour` column.

## 1.1.0 — 2026-12-21

- Coordination contours follow the band by default (2 m 37 / 19, 70 cm 39 / 21 dBu as in FCC
  land-mobile practice; other bands from the same trend), and the interference contour now
  uses the level reached 10% of the time, F(50,10). The old fixed 39 / 19 mixed the UHF
  service level with the VHF interference level.
- New station type **Handheld indoors**: a handheld with ITU-R P.2109 building entry loss
  (about 14 dB).
- Locations are places only (name, group, color, position, notes, usual antenna height). The
  equipment is chosen per study in the Study tab's **Transmitter**: a radio profile (template
  or your own) or entered details, plus antenna height (starting at the location's usual
  height), azimuth and repeater receive site. Existing locations lose their radio fields on
  first start; the locations CSV drops its radio columns.
- Results lead with the **reliable** range (8 in 10 places at that distance work), with the
  usable range (half do) beneath; "solid" is renamed "reliable". The Excellent … Very limited
  rating is no longer shown: it measured share of the study area, which Auto radius made
  meaningless.
- Place search in the header: address, city, ZIP, grid square or coordinates; the result
  marker's popup can pin the spot. Addresses use OpenStreetMap Nominatim via the server.
- One study site at a time: click a location (or pick it on the Study tab) and run. The
  per-location transmit ticks are gone; several sites can still be combined on purpose for a
  linked system or mesh ("Add another site to this study").
- The study site is drawn as a labeled, pulsing marker; other locations are small pins that
  can be hidden with the "Other locations" layer.
- Running a study clears the previous one and zooms to the new one.
- Standing settings (station types, modes, coordination contours, signal-map receiver,
  propagation model) moved to a new Settings tab; Display is renamed Results. The header
  Run button is outlined when settings have changed since the last study.
- Radius **Auto** (the default): a quick, coarse look far out finds where coverage thins to
  1 location in 10, and the study is sized to that, so there's no re-running wider to find
  the fringe.
- Radius and resolution are each one control: an Auto toggle plus a slider (radius in 5 mi /
  5 km steps; resolution in five cell sizes). After a run they show what Auto used.
- Results: the color scale's "Top" is now "Ceiling". Link planner: From (A) and To (B) each
  get a full line.
- Long jobs (studies, link checks, best spot) show an amber, shimmering status with a running
  clock; after a job of the same kind has run, it shows "0:12 of about 0:50" and a progress bar.
- Each study type rates only the modes that fit it: FM and digital voice for repeater and
  simplex, APRS / packet 1200 / 9600 for packet. Previously every mode was rated and the rings
  followed whichever voice mode reached farthest.
- Range rings are drawn for every mode in the study, one loud color per mode (hot pink, violet,
  black) on a white casing; a solid line is the reliable range, dashed the usable range. Chips on
  the Results tab turn each mode's rings on and off.
- Study types are ordered signal strength, simplex, repeater, packet / APRS, data link.
  "APRS / packet node" is now "Packet / APRS" (digipeaters, igates, BBSes, nodes) and keeps
  your frequency instead of forcing 144.390.
- Frequencies are shown and entered to four decimals (146.5200 MHz).
- Default repeater offsets follow the ARRL band plans by sub-band: 6 m −500 kHz for 51 MHz
  outputs and −1 MHz for 52–53 MHz; 33 cm −12 MHz for 918–921 MHz and −25 MHz for 927 MHz;
  +12 MHz added as a 23 cm choice.
- The locations CSV no longer has a `transmit` column (it is ignored on import).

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
