# PropMap user guide

PropMap has a map on the right and five tabs on the left: **Sites** (your locations and
radios), **Study** (the study site and what to calculate), **Results**, **Links**
(point-to-point checks) and **Settings** (standing settings you rarely change). Units switch between ft / mi and m / km in the header; imperial is the default.

## Finding a place

The search box in the header takes a street address, city, ZIP code, landmark, Maidenhead
grid square (FN00, FN00ev) or coordinates (`40.905, -79.611`). Press Enter: the map moves
there and drops a marker whose popup offers **＋ Pin here**. Grid squares and coordinates are
worked out in the browser; everything else is looked up with OpenStreetMap's Nominatim
service through the PropMap server (cached, at most one request a second, as its usage
policy asks). Set `PROPMAP_GEOCODER` to use another Nominatim-compatible server.

## 1. Locations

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
A study uses one, or details entered on the Study tab.

- **My radios** are yours. **Templates** are starting points (handhelds, mobiles, repeaters
  for every band from 10 m to 23 cm, AREDN nodes, Wi-Fi). Opening a template and saving it
  makes your own copy; the template stays as it is. "Restore missing templates" brings back
  any you've removed.
- **Antenna**: pick a type (quarter-wave, 5/8-wave, folded dipole arrays, collinears, Yagis,
  corner reflector, dish) to fill in its gain, or choose *Custom gain*. Directional types
  also set the beamwidth and front/back ratio.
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
- **Resolution**: **Auto** (the default) picks the cell size from the radius; the slider fixes it
  at 100 ft, 200 ft, 500 ft, 1000 ft or ¼ mi. Finer is slower, and very fine cells over a large
  radius are coarsened to stay within the server's cell limit (300,000 on a Raspberry Pi).
- **Environment**: trees and buildings (*bare earth* to *dense urban*) and local radio noise
  (*receiver noise only* to *city*). The note underneath shows what they cost at your
  frequency and heights.

Frequencies are shown to four decimals (146.5200 MHz).

The **Settings** tab holds what stays the same from study to study:

- **Users (station types)**: power, gain (net of feedline loss) and antenna height for each
  kind of station that will use the system. A handheld's gain left blank uses TSB-88's handheld
  antenna figures for the band (head level, body loss included: about −8 dBi on 2 m, −4 dBi on
  70 cm). **Fixed** marks an outdoor antenna above the trees and roofs (Base by default): it doesn't
  see mobile fading, so voice needs only the static level (an approximation outside TSB-88). **Handheld indoors** is a handheld inside a
  building: it adds a building entry loss of about 14 dB (ITU-R P.2109, typical older
  building) to the trees-and-buildings loss outside.
- **Modes**: for voice, the technology (wide or narrow FM, DMR, P25, NXDN) and your radio's
  sensitivity (12 dB SINAD or 5% BER; −119 dBm = 0.25 µV by default). **Needs** shows the
  resulting TSB-88 faded threshold. Data modes take a receive level directly. Also which way it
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
range rings show every mode at once, one color each (solid line = reliable range, dashed =
usable); the colored chips next to **Rings for** turn each mode's rings on or off.

- **Summary**: one line per station type, for example *Mobile: FM voice reliable to 28 mi,
  usable to 42 mi*.
- **Range grid**: each station type × mode. The bold figure is the **reliable** range (out to
  there, on average at least 90% of places at that distance reach the voice quality, by the TIA
  TSB-88 method); below it the **usable** range (at least half do, so coverage between the two is
  spotty). Green = reliable coverage, amber = only
  usable, red = neither. Click a cell to map it.
- **Range rings** (toggle in the layer menu or under the summary): a solid line at the
  reliable range, dashed at the usable range. "25 mi+" means
  coverage reaches the edge of the study.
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

  The **Mode** sets the signal needed (FM voice, MCS7…).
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
- On a Raspberry Pi, studies take about half a minute; the cell limit keeps them there.
