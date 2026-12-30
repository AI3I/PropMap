# PropMap user guide

PropMap has a map on the right and six tabs on the left: **Sites** (your locations),
**Radios** (your radio profiles and the templates), **Study** (the study site and what to calculate), **Results**, **Links**
(point-to-point checks) and **Settings** (standing settings you rarely change). Units are picked in Settings → **Units**: distance and height (imperial, the default, or
metric), power (W or dBm), antenna gain (dBi or dBd), coordinates (decimal or degrees/minutes/
seconds) and datum (WGS84, as GPS, or NAD83, as the FCC). Forms take values in those units, or a
value typed with its unit ("47 dBm", "0 dBd", "40 50 52.8 N") is converted. Text shows the chosen
unit first and the other in parentheses ("98 ft (30 m)", "50 W (47 dBm)"). Loss is always dB.
Hints sit behind the **?** beside each heading: hover or tap it.
**✕ Clear** in the header takes the coverage, outlines, path profile, best spot and search pins off the
map without reloading the page (your locations, study sites and settings stay). The **▤ Layers** button in the header opens the list of map layers: base map, place names,
coverage outlines, other locations and grid squares.

## Signing in and your account

PropMap opens with a sign-in page. Your locations, settings and saved studies are your own;
other users don't see them (station templates are shared). There are three roles:

- **User**: their own locations, settings and studies.
- **Power User**: also sees **shared** locations (marked *by* the owner's callsign or user name),
  view only: they can run studies from them but not change them.
- **Site Manager**: also shares and unshares locations (tick *Shared* in the editor), and edits and
  deletes shared ones.
- **Administrator**: everything a Site Manager does, and manages users.

Shared locations have their own section on the Sites tab, below **My locations**, so
they don't crowd your own; **Hide** takes them out of the list and off the map (except any in the current
study), and **Show** brings them back. The study-site picker lists them separately too.

**Forgot your password?** If your administrator has set up email, the sign-in page has a link that
emails you a reset link (good once, for an hour). Set your address under the account menu →
**Profile**; an administrator can also set it in **Manage users**. The account menu at the top right
(your name) has **Saved studies**, **Profile** (your name, callsign and email address), **Change password** and **Sign out**; administrators also get
**Manage users**: add a user (name, password, role), edit one (rename, reset the
password, change the role, disable), or delete one along with their data. PropMap won't let the last
administrator be removed or demoted. **Impersonate** uses PropMap as that user, to set up their locations,
settings and studies for them: everything you do is saved as theirs, your administrator powers are off,
and the account button turns orange and reads *as NAME*. **Back to my account** in its menu returns you.
The server log notes each start and stop.

**Saving a study**: after a run, **☆ Save study** in Results stores it under a name, map and
results included. Saved studies are listed at the top of the Study tab: **Open** brings one
back exactly as it was without re-running, and you can rename or delete them.

**Moving a pin**: pins stay put when clicked or dragged by accident. To move one, open its
popup and choose **✥ Move pin**, then drag it; or type new coordinates in **✎ Edit location**.

## Defaults (Settings tab)

**Map defaults** set how the map opens: base map (Plain (light gray, nothing to compete with the coverage), Streets, Topographic or Satellite), place names
above the coverage, other locations (pins not in the study) and grid squares. **Study defaults** set where
the Study tab's Radius and Resolution sliders start (out of the box: Auto radius, 300 ft cells).
**Station defaults by band** set what each station type (handheld, handheld indoors,
mobile, base) starts with for a study on that band, and the **coverage criteria defaults** set the
TSB-88 voice quality, reliability target and location spread.
Picking one applies it now; **Save as defaults** keeps it for every visit.

On the Study tab, **Station types** and **Coverage criteria** hold this study's values.
Changing the study's band (2 m to 1.25 m, say) brings that band's defaults along; edits there
change only this study; **↺ Band defaults** puts them back. Moving a slider on the
Study tab, or a layer in the **Layers** menu, changes only the current study or view.

## Finding a place

The search box in the header takes a street address, city, ZIP code, landmark, Maidenhead
grid square (FN00, FN00ev) or coordinates (`40.905, -79.611`). Press Enter: the map moves
there and drops a marker whose popup offers **＋ Pin here**. Grid squares and coordinates are
worked out in the browser; everything else is looked up with OpenStreetMap's Nominatim
service through the PropMap server (cached, at most one request a second, as its usage
policy asks). Set `PROPMAP_GEOCODER` to use another Nominatim-compatible server.

## 1. Locations

**＋ Location** opens a blank location to fill in from coordinates you already have: decimal
latitude and longitude, or a grid square. Paste a pair such as `40.8480, -79.8842` or
`40°50'52.8"N 79°53'03"W` into Latitude and both boxes fill in. The editor and pin popups also show
the position in degrees/minutes/seconds, as GPS (WGS84) and, in North America, NAD83(2011), the
datum the FCC and frequency coordinators use (about 2 m apart; converted with NGS parameters).
Each location also has a **Plus Code** (Open Location Code, e.g. `87G2R4X8+68`): an open standard
from Google, worked out in PropMap with no service involved. Search takes full codes, short codes
near the map view (`R4X8+68`), or a short code with a place (`R4X8+68 Butler, PA`); pasting a full code
into Latitude fills both boxes.

A new account starts with example locations in two groups, *Examples: mountaintops* (height from
the terrain) and *Examples: skyscrapers* (the antenna at the roof, hundreds of feet up), so there is
something to run a study on right away. They're ordinary locations: edit or delete them; they
aren't added again.

A location is a place on the map: a tower, a hilltop, a home station. It holds only the place:
name, group, color, coordinates (or grid square), notes and its **usual antenna height**
(where antennas normally go there). The radio and antenna are chosen per study, on the Study
tab.

- **Add one**: double-click the map, use **＋ Pin** and click, or find it with the search box.
  Drag a pin to move it.
- **Edit**: double-click the pin or its row, or click the pin and choose **Edit location**.
  You can type a Maidenhead grid square (4, 6 or 8 characters) to move the pin there.
- **Study site**: click a location's row to make it the study site. It is drawn as a pulsing
  dot with its name; the other locations are small pins, which you can hide with the
  **Other locations** layer (map layers button, top right).

The list is sorted by group, then by name. **Color**: pick one of 64 swatches, a group's
color from the **Groups** row (hover for the group name), or any color with **Custom…**.
A location takes its group's color when you
put it in a group (or import it without a color); you can still change it, and **Use this
color for all in "group"** in the editor recolors the whole group.

## 2. Radios

A radio profile is a reusable transmitter: power, frequency, antenna and feedline loss.
They're on the **Radios** tab. A study uses one, or details entered on the Study tab.

- **My radios** are yours. **Templates** are starting points (handhelds, mobiles, repeaters
  for every band from 10 m to 23 cm, AREDN nodes, Wi-Fi). Opening a template and saving it
  makes your own copy; the template stays as it is. "Restore missing templates" brings back
  any you've removed.
- **Antenna**: pick a type to fill in its gain, or choose *Custom gain*. The menu is grouped:
  handheld and mobile (rubber duck, long whip, quarter-, half- and 5/8-wave, dual-band whips);
  base verticals (J-pole / Slim Jim, discone, folded dipoles and arrays, collinears, dual-band
  verticals); horizontal omnis for SSB (halo, Big Wheel); directional (Yagis of 3 to 11
  elements, Moxon, quads, log-periodic, corner reflector, 90° and 120° panels); and microwave
  (60°, 90° and 120° sectors, dish). Dual-band antennas take their 2 m or 70 cm gain from the
  radio's frequency. Directional types also set the beamwidth and front/back ratio; point them
  with the Azimuth box on the Study tab. Gains are typical published figures; vendor numbers
  for verticals often run a dB or two high.
- **Type: Repeater** adds:
  - **Input frequency** and **offset**: the offset menu lists the common splits for the
    band (for example ±600 kHz or ±1 MHz on 2 m; −1 MHz or −500 kHz on 6 m); you can also
    type any input frequency.
  - **Duplexer**: cavity, compact or none, with a typical insertion loss filled in for the
    band. Use your duplexer's spec sheet figure if you have it. The loss applies to both
    transmit and receive.
  - Studying a repeater profile, the Study tab's **Repeater receive site** can be *Same site*
    or another location (**split site**): talk-in is then calculated to that location at its
    usual antenna height, with no duplexer loss.

## 3. Running a study

A study answers one question about one site:

1. **Transmitter**: the location (pick it at the top of the Study tab, click its row in
   Sites, or click its pin and choose **Run coverage from here**), then the **station**:
   - **Radio profile**: a template (handhelds, mobiles, repeaters for every band, AREDN, Wi-Fi)
     or one of your radios. Picking one sets the study frequency to the radio's.
   - **Enter details**: TX power, antenna gain and feedline loss.

   **Antenna height** starts at the location's usual height; type another to try it. Azimuth
   appears for directional antennas, **Repeater receive site** for repeater profiles.
2. **Study type**: decides what the results mean (table below).
3. **Band, radius, environment**, then **▶ Run coverage**.

Each run replaces the previous one on the map and zooms to it.

**Several sites in one study** is for systems that work together: a linked repeater system,
simulcast, or a mesh. Use **Add another site to this study** (or Ctrl-click rows, or
**Add to this study** in a pin's popup). Results then show the combined footprint, which site is
strongest where, and how many sites reach each spot. For comparing two separate candidate
sites, run them one at a time and use **Compare** on the Results tab instead.

| Study type | Users rated | Extras |
|---|---|---|
| Signal strength only | none | just the signal map |
| Simplex / base station | handheld, mobile, base | |
| Repeater | handheld, mobile, base | coordination contours |
| Packet / APRS | handheld, mobile, base on APRS and packet 1200 / 9600 | digipeaters, igates, BBSes, nodes; keeps your frequency (144.390 if it was off the packet bands) |
| Data link / mesh | dish, panel, omni, Wi-Fi device on MCS data rates | switches to 2437 MHz |

Then:

- **Band / frequency**: choosing a band fills in its simplex calling frequency; picking a radio
  profile sets its frequency. Either can be overtyped.
- **Radius**: **Auto** (the default) takes a quick, coarse look far out (up to about 185 mi
  below 100 MHz, 150 mi on 2 m and 70 cm, 100 mi on 33/23 cm, 60 mi on microwave), finds
  where coverage thins to 1 location in 10 for any station type and mode, and sizes the study
  to that plus 10%; the slider then shows the radius it used. Drag the slider (5 mi steps, ticks
  at 25 / 50 / 75 / 100 / 150 mi) to set a fixed radius instead; if coverage then reaches the
  edge, the Results tab offers to re-run with Auto.
- **Resolution**: **300 ft** is the default; **Auto** picks the cell size from the radius; the slider fixes it
  at 100, 150, 200, 300, 500, 750 or 1000 ft, or ¼ mi. Finer is slower, and very fine cells over a large
  radius are coarsened to stay within the server's cell limit.
- **Environment**: trees and buildings (*bare earth* to *dense urban*) and local radio noise
  (*receiver noise only* to *city*). The note underneath shows what they cost at your
  frequency and heights.

Frequencies are shown to four decimals (146.5200 MHz).

The **Settings** tab holds what stays the same from study to study:

- **Users (station types)**: power, gain (net of feedline loss) and antenna height for each
  kind of station that will use the system. A handheld's gain starts at TSB-88's handheld
  antenna figure for the band (blank also means that figure) (head level, body loss included: about −8 dBi on 2 m, −4 dBi on
  70 cm). **Fixed** marks an outdoor antenna above the trees and roofs (Base by default): it doesn't
  see mobile fading, so voice needs only the static level (an approximation outside TSB-88). **Handheld indoors** is a handheld inside a
  building: it adds a building entry loss of about 14 dB (ITU-R P.2109, typical older
  building) to the trees-and-buildings loss outside.
- **Modes**: for voice, the technology (wide or narrow FM, DMR, P25, NXDN) and your radio's
  sensitivity (12 dB SINAD or 5% BER; −119 dBm = 0.25 µV by default). **Needs** shows the
  resulting TSB-88 faded threshold. Data modes take a receive level directly, an estimate (TSB-88 has none for data). Also which way it
  must work: *both ways*,
  *you → site* (the site must hear you) or *site → you*.
- **Coverage criteria (TIA TSB-88)**: the voice quality at the edge (DAQ 3.0, 3.4 or 4.0),
  what "reliable" means (90% of places for LMR, 95% or 97% for public safety) and the location
  spread (8 dB general, 5.6 dB with detailed clutter data). See [How the model works](MODEL.md).
- **Repeater coordination contours** (repeater studies): service and interference levels in
  dBµV/m and the receive height (30 ft). Left blank they follow the band: 2 m 37 / 19,
  1.25 m 38 / 20, 70 cm 39 / 21, 33 cm 40 / 22 (FCC land-mobile values), and 10 m 34 / 16,
  6 m 35 / 17, 23 cm 41 / 23 from the same trend. The service contour is the level reached
  50% of the time, the interference contour 10% of the time.
- **Signal map receiver**: the receiver used for the plain signal-strength map.
- **Propagation model**: climate, ground, refractivity and the reliability percentages.
  The defaults suit most of North America.

After a study, changing any setting outlines **▶ Run coverage** in the header (and the
Study tab says so); run it again to update.

The first study in a new area downloads terrain, so it's slower; later ones use the cache.

## 4. Reading the results (Results tab)

Each study type rates the modes that fit it: FM and digital voice for repeaters and simplex;
APRS 1200, packet 1200 and packet 9600 for packet; the data-rate tiers for data links. The
coverage outlines on the map can show any station type × mode, each in its own color. Every
line has its own switch: the **Coverage outlines** table has a Reliable and a Usable checkbox for
each station type × mode (the column headings switch a whole column), and the same lines are
listed in the **Layers** menu in the header. They start off; a line you switch on stays on for later studies.

**Bands** in Results picks the color steps: S-meter units (IARU: S1 … S9 6 dB apart, then S9+10 … S9+40) or 3, 6 or 10 dB. Click any band in the map legend (for example *−110 … −104*) to hide it on the map; click it
again to bring it back. Changing the view, floor, ceiling or band size shows every band again.

Place names are drawn above the coverage colors so towns stay readable; turn *Place names above
coverage* off in the **Layers** menu if you don't want them.

**Resolution and the cell limit**: each study has at most a fixed number of cells (4 million by
default; `PROPMAP_MAX_CELLS`). The finest cell size is therefore about the study's width divided by
2,000: 200 ft out to about 38 mi, 100 ft out to about 19 mi, roughly 500 ft at a 95 mi radius. The Resolution control says when your radius will coarsen the cells, and the radius
that allows the size you picked.

Pins for locations that aren't in the study can be turned off with **Show other locations** in
Results or *Other locations* in the **Layers** menu; Settings → Map defaults sets whether they show
when PropMap opens.

- **Summary**: one line per station type, for example *Mobile: FM voice reliable to 28 mi,
  usable to 42 mi*.
- **Range grid**: each station type × mode. The bold figure is the **reliable** range (out to
  there, on average at least 90% of places at that distance reach the voice quality, by the TIA
  TSB-88 method); below it the **usable** range (at least half do, so coverage between the two is
  spotty). Green = reliable coverage, amber = only
  usable, red = neither. Click a cell to map it.
- **Coverage outlines** (toggle each line in the table under the summary or in the **Layers** menu): traced around where
  coverage really reaches, following the terrain. Solid = the reliable target (90% by default),
  dashed = 50% (usable). Tiny isolated pockets are left off so the lines stay readable; the
  coverage map itself still shows them. Range figures ("25 mi+" = coverage reaches the edge of
  the study) are in the grid.
- **Studies survive restarts**: the last 8 studies are saved on the server, so the map a browser
  is showing comes back after PropMap is restarted or updated.
- **Coverage by distance**: the share of locations that work in each distance band for each
  mode, for the selected station type.
- **Coordination contours** (repeater studies): area and distance of the service and
  interference contours, and a map view of both.
- **Map views**: signal level; strongest site (each spot colored by the site heard best);
  how many sites reach each spot; coordination contours; or any station type × mode,
  colored by fade margin.
- S-units are on the IARU scale (S9 = −93 dBm, 6 dB per unit), marked "(IARU)". FM radios'
  meters are compressed and read differently: an S3–S5 on a mobile is often −115 … −105 dBm.
- **Hover** the map for the signal from each site and which modes work there. The readout
  also shows the coordinates and grid square.
- **Compare**: after two or more studies, pick an earlier one to see coverage gained and
  lost, in area and on the map.
- **Download KMZ** for Google Earth, or **Printable report** for a one-page summary to print
  or save as PDF.

## 5. Path profiles and links

- **⟋ Path profile**: click two points (or **Profile from here** in a pin's popup). The
  drawer shows terrain with earth curvature, line of sight, the first Fresnel zone, path
  loss and the link budget both ways. **Clear path ✕** or Esc removes it.
- **Links tab**:
  - **Two locations (point to point)**: pick A and B; you get received signal and margin both
    ways, distance, path clearance and a verdict, with a button for the path profile.
  - **Study sites / all / a group**: every pair at once, as a grid colored by fade margin.
    Click a cell for its path profile.

  The **Mode** sets the signal needed (FM voice, MCS7…). Under **Radio at each location**, pick
  the radio at each end (a repeater at one, a mobile at the other, a dish on a tower…); a location
  left on *Study tab radio* uses the Study tab's radio. Choices are remembered in this browser.
  Each direction uses the transmitting radio's power, gain, loss and frequency and the receiving
  radio's gain and loss; antenna heights come from the locations.
- **⌖ Best spot**: click two corners of an area, choose the radio, antenna height, station
  type and mode, and PropMap ranks the highest ground in each part of the area (about one
  spot every 2½ mi, up to 100) by how much each would cover. Click a numbered marker to pin
  it, then run a full study there. **Clear** removes the area and markers; clicking
  **⌖ Best spot** again starts over.

## 6. Import and export

- **Locations CSV** (export / import). One row per location; only `name`, `lat` and `lon`
  (or `grid`) are required. A row whose name matches an existing location updates it.

      name,group,lat,lon,height_ft,color,notes,grid
      Hilltop,Towers,40.98600,-79.61200,100,#e6194b,,FN00ex

  `height_ft` / `height_m` is the usual antenna height. Common alternative headers
  (`Latitude`, `Locator`…) are recognized; radio columns (power, frequency…) are ignored,
  since the equipment is chosen per study.
- **Radio Mobile unit lists** (the semicolon-separated `*_unit_list.csv` export: name;
  latitude; longitude; antenna height in meters; …) import directly with the same button.
- **Backup (JSON)** saves your locations, your radios and the study settings; importing it
  restores them.
- **Save as defaults** (Settings) stores the current settings as the starting point.

## 7. Tips

- Talk-back is usually the limit: a 5 W handheld reaches a 50 W repeater about 10 dB weaker
  than the repeater reaches it. The grid notes say when this is the case.
- Antenna height matters more than power. Try the Compare view with two heights.
- At UHF and microwave, set trees and buildings realistically; bare earth is optimistic.
