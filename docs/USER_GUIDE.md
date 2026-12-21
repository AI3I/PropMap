# PropMap user guide

PropMap has a map on the right and four tabs on the left: **Sites** (your locations and
radios), **Study** (what to calculate), **Display** (results) and **Links** (point-to-point
checks). Units switch between ft / mi and m / km in the header; imperial is the default.

## 1. Locations

A location is a pin on the map: a repeater site, a home station, a tower you're
considering.

- **Add one**: double-click the map, or use **＋ Pin** and click. Drag a pin to move it.
- **Edit**: double-click the pin or its row, or click the pin and choose **Edit**. Set the
  name, group, colour, antenna height, radio and notes. You can also type a Maidenhead
  grid square (4, 6 or 8 characters) to place the pin in the middle of that square.
- **Transmit**: ticked locations transmit in coverage studies (shown as dots); unticked
  ones are plain pins. Tick a group heading to tick the whole group.
- **Directional antennas**: give the location an azimuth; the beamwidth and front/back
  ratio come from its radio (or the location's own fields).
- **Radius override**: limits how far that one site is calculated.

The list is sorted by group, then by name.

## 2. Radios

A radio profile is a reusable transmitter: power, frequency, antenna and feedline loss.
Locations either use a profile or have their own custom values.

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
  - On a location using a repeater profile, **Repeater receive site** can be *Same site*
    or another location (**split site**): talk-in is then calculated to that location's
    antenna, height and feedline, with no duplexer loss.

## 3. Running a study

On the **Study** tab, choose a **Study type** first. It decides which settings appear and
what the results mean:

| Study type | Users rated | Extras |
|---|---|---|
| Repeater | handheld, mobile, base | coordination contours |
| Simplex / base station | handheld, mobile, base | |
| APRS / packet node | handheld, mobile, base on APRS and packet only | switches to 144.390 MHz |
| Data link / mesh | dish, panel, omni, Wi-Fi device on MCS data rates | switches to 2437 MHz |
| Signal strength only | none | just the signal map |

Then:

- **Band / frequency**: choosing a band fills in its simplex calling frequency. A site with
  its own radio uses that radio's frequency.
- **Radius**: the 25 / 50 / 75 / 100 mi buttons are quick picks. Wide-area systems need a
  larger radius; if coverage reaches the edge, the Display tab offers to re-run wider.
- **Resolution**: *Auto* picks the cell size from the radius.
- **Users (station types)**: power, gain (net of feedline loss) and antenna height for each
  kind of station that will use the system.
- **Modes**: the signal each mode needs (dBm) and which way it must work: *both ways*,
  *you → site* (the site must hear you) or *site → you*.
- **Repeater coordination** (repeater studies): service and interference contour levels in
  dBµV/m and the receive height they're measured at.
- **Environment**: trees and buildings (*bare earth* to *dense urban*) and local radio noise
  (*receiver noise only* to *city*). The note underneath shows what they cost at your
  frequency and heights.
- **Signal map receiver**: the receiver used for the plain signal-strength map.
- **Propagation model**: climate, ground, refractivity and the reliability percentages.
  The defaults suit most of North America.

Run it with **▶ Run coverage** (header or Study tab), or **Run coverage** in a location's
popup for that site alone. After a study, the Study tab says when settings have changed
since; **Re-run coverage** runs the same sites again.

The first study in a new area downloads terrain, so it's slower; later ones use the cache.

## 4. Reading the results (Display tab)

- **Summary**: one line per station type, for example *Mobile: voice usable to 23 mi; APRS
  works to 19 mi*.
- **Rating grid**: each station type × mode, rated by the share of the study area that
  works (Excellent 80%+, Good 60%+, Fair 35%+, Limited 10%+, Very limited) with its usable
  range. Click a cell to map it.
- **Range rings** (toggle in the layer menu or under the summary): **solid** is where 80%
  or more of locations at that distance work; **usable** is 50% or more. "25 mi+" means
  coverage reaches the edge of the study.
- **Coverage by distance**: the share of locations that work in each distance band for each
  mode, for the selected station type.
- **Coordination contours** (repeater studies): area and distance of the service and
  interference contours, and a map view of both.
- **Map views**: signal level; strongest site (each spot coloured by the site heard best);
  how many sites reach each spot; coordination contours; or any station type × mode,
  coloured by fade margin.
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
  - **Ticked / all / a group**: every pair at once, as a grid coloured by fade margin.
    Click a cell for its path profile.

  The **Mode** sets the signal needed (FM voice, MCS7…).
- **⌖ Best spot**: click two corners of an area, choose the radio, antenna height, station
  type and mode, and PropMap ranks the highest points in the area by how much each would
  cover. Click a numbered marker to pin it, then run a full study there.

## 6. Import and export

- **Locations CSV** (export / import). One row per location; only `name`, `lat` and `lon`
  (or `grid`) are required. A row whose name matches an existing location updates it.

      name,group,lat,lon,height_ft,transmit,radio,power_w,freq_mhz,gain_dbi,loss_db,azimuth,beamwidth,front_back_db,radius_mi,color,notes,grid
      Hilltop repeater,Repeaters,40.98600,-79.61200,100,yes,,50,146.94,6,2,,,,,#e6194b,,FN00ex

  Use `height_m` / `radius_km` for metric. `radio` may name a radio profile. Common
  alternative headers (`Latitude`, `Power (W)`, `Frequency`, `Locator`…) are recognised.
- **Radio Mobile unit lists** (the semicolon-separated `*_unit_list.csv` export: name;
  latitude; longitude; antenna height in metres; …) import directly with the same button.
- **Backup (JSON)** saves your locations, your radios and the study settings; importing it
  restores them.
- **Save as defaults** (Study tab) stores the current study settings as the starting point.

## 7. Tips

- Talk-back is usually the limit: a 5 W handheld reaches a 50 W repeater about 10 dB weaker
  than the repeater reaches it. The grid notes say when this is the case.
- Antenna height matters more than power. Try the Compare view with two heights.
- At UHF and microwave, set trees and buildings realistically; bare earth is optimistic.
- On a Raspberry Pi, studies take about half a minute; the cell limit keeps them there.
