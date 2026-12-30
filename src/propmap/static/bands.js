"use strict";
// Frequency presets: [group, label, MHz, lo, hi]. MHz is the band's simplex calling frequency;
// lo/hi let a typed frequency find its band.
// ITM (Longley-Rice) is only valid 20 MHz – 20 GHz; entries outside that are listed but disabled.
const BANDS = [
  ["Amateur — HF", "160 m", 1.9, 1.8, 2.0],
  ["Amateur — HF", "80 m", 3.9, 3.5, 4.0],
  ["Amateur — HF", "60 m", 5.357, 5.3305, 5.405],
  ["Amateur — HF", "40 m", 7.2, 7.0, 7.3],
  ["Amateur — HF", "30 m", 10.125, 10.1, 10.15],
  ["Amateur — HF", "20 m", 14.2, 14.0, 14.35],
  ["Amateur — HF", "17 m", 18.12, 18.068, 18.168],
  ["Amateur — HF / 6 m", "15 m", 21.3, 21.0, 21.45],
  ["Amateur — HF / 6 m", "12 m", 24.95, 24.89, 24.99],
  ["Amateur — HF / 6 m", "10 m FM", 29.6, 28.0, 29.7],
  ["Amateur — HF / 6 m", "6 m FM", 52.525, 50.0, 54.0],
  ["Amateur — VHF / UHF", "2 m FM", 146.52, 144.0, 148.0],
  ["Amateur — VHF / UHF", "2 m APRS", 144.39, 144.389, 144.391],
  ["Amateur — VHF / UHF", "1.25 m", 223.5, 222.0, 225.0],
  ["Amateur — VHF / UHF", "70 cm FM", 446.0, 420.0, 450.0],
  ["Amateur — microwave", "33 cm", 927.5, 902.0, 928.0],
  ["Amateur — microwave", "23 cm", 1294.5, 1240.0, 1300.0],
  ["Amateur — microwave", "13 cm", 2304.1, 2300.0, 2450.0],
  ["Amateur — microwave", "5 cm", 5760.1, 5650.0, 5925.0],
  ["Amateur — microwave", "3 cm", 10368.1, 10000.0, 10500.0],
  ["Amateur — microwave", "1.2 cm", 24192.1, 24000.0, 24250.0],
  ["Data / mesh (Part 97 and Wi-Fi)", "AREDN 900 MHz", 912.0, 912.0, 912.0],
  ["Data / mesh (Part 97 and Wi-Fi)", "AREDN 2.4 GHz ch −2", 2397.0, 2397.0, 2397.0],
  ["Data / mesh (Part 97 and Wi-Fi)", "Wi-Fi 2.4 GHz ch 1", 2412.0, 2412.0, 2412.0],
  ["Data / mesh (Part 97 and Wi-Fi)", "Wi-Fi 2.4 GHz ch 6", 2437.0, 2437.0, 2437.0],
  ["Data / mesh (Part 97 and Wi-Fi)", "AREDN / Wi-Fi 5.8 GHz ch 161", 5805.0, 5805.0, 5805.0],
  ["Personal radio", "CB ch 19", 27.185, 26.96, 27.41],
  ["Personal radio", "CB ch 9 (emergency)", 27.065, 27.065, 27.065],
  ["Personal radio", "FRS ch 1", 462.5625, 462.5625, 462.5625],
  ["Personal radio", "GMRS ch 20 (462.675)", 462.675, 462.55, 462.725],
  ["Personal radio", "GMRS repeater input", 467.675, 467.55, 467.725],
  ["Personal radio", "MURS ch 1", 151.82, 151.82, 151.94],
  ["Personal radio", "MURS ch 4 / 5", 154.57, 154.57, 154.6],
  ["Other services", "Marine VHF ch 16", 156.8, 156.0, 162.025],
  ["Other services", "NOAA Weather Radio", 162.55, 162.4, 162.55],
  ["Other services", "Airband (121.5)", 121.5, 118.0, 137.0],
].map(([group, name, mhz, lo, hi]) => ({ group, name, mhz, lo, hi, ok: mhz >= 20 && mhz <= 20000 }));

// Legal power limits (W) and one-line tips, by band name.
const BAND_EXTRA = {
  "15 m": { tip: "Only ground wave is modeled; real 15 m range is mostly skywave." },
  "12 m": { tip: "Only ground wave is modeled; real 12 m range is mostly skywave." },
  "10 m FM": { tip: "Ground wave modeled. Near solar maximum, skip can carry 10 m far beyond this map." },
  "6 m FM": { tip: "Bends over terrain well. Summer sporadic-E openings can reach 1,000+ mi (not modeled)." },
  "2 m FM": { tip: "The all-round repeater band: bends over hills better than 70 cm." },
  "2 m APRS": { tip: "APRS: a short packet only needs a few dB of margin, but must reach a digipeater or igate." },
  "1.25 m": { tip: "Behaves between 2 m and 70 cm; fewer radios on the band." },
  "70 cm FM": { tip: "Gets into buildings better than 2 m but shadows more behind terrain and trees." },
  "33 cm": { tip: "Mostly line of sight; trees and buildings cost real dB. Antenna height matters most." },
  "23 cm": { tip: "Mostly line of sight; trees and buildings cost real dB. Antenna height matters most." },
  "13 cm": { tip: "Line of sight only: point-to-point links with dishes. Check the path profile's Fresnel clearance." },
  "5 cm": { tip: "Line of sight only: point-to-point links with dishes. Check the path profile's Fresnel clearance." },
  "3 cm": { tip: "Line of sight only; rain fade matters at 10 GHz (not modeled)." },
  "CB ch 19": { max: 4, tip: "4 W AM limit (12 W PEP SSB). Near solar maximum, skip brings distant signals." },
  "CB ch 9 (emergency)": { max: 4, tip: "4 W AM limit. Monitored for emergencies in some areas." },
  "FRS ch 1": { max: 2, tip: "2 W limit, fixed antenna, no repeaters: expect short range." },
  "GMRS ch 20 (462.675)": { max: 50, tip: "Up to 50 W (5 W typical handheld); repeaters allowed. License required." },
  "GMRS repeater input": { max: 50, tip: "Repeater input: what the repeater hears from you; up to 50 W." },
  "MURS ch 1": { max: 2, tip: "2 W limit, no repeaters; external antennas allowed." },
  "MURS ch 4 / 5": { max: 2, tip: "2 W limit, no repeaters; external antennas allowed." },
  "Marine VHF ch 16": { max: 25, tip: "25 W limit (1 W low power). Over water, range is set mostly by antenna height." },
  "NOAA Weather Radio": { tip: "Receive only: transmitters are high power on high sites." },
  "Airband (121.5)": { tip: "Aircraft fly high: set a large receiver height to model air-to-ground." },
};
BANDS.forEach((b) => Object.assign(b, BAND_EXTRA[b.name] || {}));

// Narrowest band containing f wins (so 144.390 picks APRS, not 2 m FM).
function bandFor(f) {
  let best = -1;
  BANDS.forEach((b, i) => { if (f >= b.lo - 1e-6 && f <= b.hi + 1e-6 && (best < 0 || b.hi - b.lo < BANDS[best].hi - BANDS[best].lo)) best = i; });
  return best;
}

// Frequencies are always shown to four decimals (146.5200), as hams write them.
const mhz4 = (f) => (f == null || f === "" || isNaN(+f) ? "" : (+f).toFixed(4));
// Re-show every MHz input (data-mhz) in that form, whether the user typed it or the code filled it.
function fmtMHzInputs(root = document) { root.querySelectorAll("input[data-mhz]").forEach((el) => { if (el.value !== "") el.value = mhz4(el.value); }); }
document.addEventListener("change", (e) => { if (e.target.matches?.("input[data-mhz]") && e.target.value !== "") e.target.value = mhz4(e.target.value); }, true);

// Pair a <select> with a MHz <input>: picking a band fills the input, typing selects the band.
function bindBandPicker(select, input, { allowBlank = false, blankLabel = "Use network frequency" } = {}) {
  const groups = {};
  BANDS.forEach((b, i) => (groups[b.group] ||= []).push([b, i]));
  select.innerHTML = (allowBlank ? `<option value="blank">${blankLabel}</option>` : "") + `<option value="custom">Custom frequency</option>` +
    Object.entries(groups).map(([g, list]) => `<optgroup label="${g}">${list.map(([b, i]) =>
      `<option value="${i}" ${b.ok ? "" : "disabled"}>${b.name} — ${mhz4(b.mhz)} MHz</option>`).join("")}</optgroup>`).join("");
  const sync = () => {
    const f = parseFloat(input.value);
    if (isNaN(f)) { select.value = allowBlank ? "blank" : "custom"; return; }
    const i = bandFor(f);
    select.value = i >= 0 && BANDS[i].ok ? String(i) : "custom";
  };
  select.addEventListener("change", () => {
    if (select.value === "blank") input.value = "";
    else if (select.value !== "custom") input.value = mhz4(BANDS[+select.value].mhz);
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  input.addEventListener("input", sync);
  input.addEventListener("change", sync);
  return sync;
}

// ---------------------------------------------------------------- repeaters
// Default US input offsets (output -> input), following the ARRL band plans; coordinators' regional
// plans differ, so every repeater profile can pick another offset. and typical duplexer insertion loss per path.
// Loss figures are typical of band-pass/band-reject cavity duplexers from the usual makers;
// check the spec sheet (or a return-loss/insertion-loss sweep) of the actual unit.
const REPEATER_BANDS = [
  { band: "10 m", lo: 29.5, hi: 29.7, offset: () => -0.1, alts: [-0.1], cavity: 1.5,
    note: "−100 kHz. A 29 MHz duplexer is physically huge, so many 10 m repeaters are split-site or use separate TX/RX antennas." },
  { band: "6 m", lo: 51.0, hi: 54.0, offset: (f) => (f < 52 ? -0.5 : -1.0), alts: [-1.0, -0.5], cavity: 1.5,
    note: "ARRL band plan: −500 kHz for 51 MHz outputs, −1 MHz for 52–53 MHz outputs; some regions differ. Split sites are common to avoid desense." },
  { band: "2 m", lo: 144.5, hi: 148.0, offset: (f) => (f >= 147.0 && f < 147.4 ? 0.6 : -0.6), alts: [-0.6, 0.6, -1.0, 1.0], cavity: 1.3,
    note: "±600 kHz is standard (− below 147.000 MHz, + for 147.000–147.390); some regions also use 1 MHz splits. Use your coordinator's pairing." },
  { band: "1.25 m", lo: 222.0, hi: 225.0, offset: () => -1.6, alts: [-1.6], cavity: 1.2, note: "−1.6 MHz." },
  { band: "70 cm", lo: 420.0, hi: 450.0, offset: (f) => (f >= 445 ? -5 : 5), alts: [5, -5], cavity: 1.2,
    note: "±5 MHz: + for 442–445 MHz outputs, − for 447–450 MHz (local band plans vary)." },
  { band: "33 cm", lo: 902.0, hi: 928.0, offset: (f) => (f < 925 ? -12 : -25), alts: [-12, -25], cavity: 1.5, note: "−12 MHz for 918–921 MHz outputs, −25 MHz for 927 MHz outputs (927 → 902); regional plans vary." },
  { band: "23 cm", lo: 1240.0, hi: 1300.0, offset: () => -12, alts: [-12, 12, -20], cavity: 1.5, note: "12 MHz split; the direction varies by region. Some areas use 20 MHz." },
  { band: "GMRS", lo: 462.55, hi: 462.725, offset: () => 5, alts: [5], cavity: 1.2, note: "+5 MHz (462 → 467 MHz)." },
];
function repeaterPlan(f) {
  f = +f;
  const b = REPEATER_BANDS.find((x) => f >= x.lo - 1e-6 && f <= x.hi + 1e-6);
  if (!b) return null;
  const off = b.offset(f);
  return { band: b.band, offset: off, input: +(f + off).toFixed(4), alts: b.alts, cavity: b.cavity, note: b.note };
}
function offsetLabel(off) {
  const a = Math.abs(off), sg = off >= 0 ? "+" : "−";
  return a < 1 ? `${sg}${Math.round(a * 1000)} kHz` : `${sg}${+a.toFixed(4)} MHz`;
}
const DUPLEXERS = {
  cavity: { label: "Cavity duplexer (band-pass/band-reject)", db: (p) => p?.cavity ?? 1.3 },
  compact: { label: "Compact / mobile-style duplexer", db: (p) => +((p?.cavity ?? 1.3) + 0.7).toFixed(1) },
  none: { label: "None: separate TX and RX antennas, or split site", db: () => 0 },
  custom: { label: "Custom insertion loss", db: null },
};

// ---------------------------------------------------------------- antennas
// Gains in dBi (dBd + 2.15). Directional ones set a beamwidth and front/back ratio; the
// location's azimuth says which way they point.
// Antenna presets for radio profiles, grouped as the menu shows them. gain in dBi; gains = [2 m, 70 cm]
// for dual-band antennas (the one nearer the radio's frequency applies); bw = horizontal -3 dB
// beamwidth (directional only), fb = front-to-back. Figures are typical published dBi; vendor
// numbers for verticals run optimistic, so real-world gain is often a dB or two lower.
const ANT_GROUPS = ["Handheld & mobile", "Base: vertical omni", "Base: horizontal omni (SSB / weak signal)", "Directional", "Microwave / data", "Other"];
const ANTENNAS = {
  custom: { label: "Custom gain", group: "Other" },
  duck: { label: "Handheld rubber duck", gain: -2, group: "Handheld & mobile" },
  hhwhip: { label: "Handheld long whip (aftermarket, about ¼ wave on 2 m)", gain: 0, group: "Handheld & mobile" },
  quarter: { label: "Quarter-wave whip / ground plane", gain: 2.1, group: "Handheld & mobile" },
  halfmob: { label: "Half-wave mobile whip", gain: 2.1, group: "Handheld & mobile" },
  fiveeighth: { label: "5/8-wave whip / ground plane", gain: 3, group: "Handheld & mobile" },
  dbmob: { label: "Dual-band mobile whip, about 1 m", gains: [2.15, 5.5], group: "Handheld & mobile" },
  dbmobl: { label: "Dual-band mobile whip, about 1.5 m", gains: [4.5, 7.2], group: "Handheld & mobile" },
  jpole: { label: "J-pole / Slim Jim (end-fed half-wave)", gain: 2.1, group: "Base: vertical omni" },
  discone: { label: "Discone (wideband)", gain: 0, group: "Base: vertical omni", note: "Wideband but low gain; best suited to receive and scanner sites." },
  dipole: { label: "Folded dipole, single, side-mounted", gain: 2.1, group: "Base: vertical omni", note: "Side-mounting skews the pattern toward the open side by a few dB." },
  fd2: { label: "Folded dipole array, 2-bay (3 dBd)", gain: 5.1, group: "Base: vertical omni" },
  fd4: { label: "Folded dipole array, 4-bay (6 dBd)", gain: 8.1, group: "Base: vertical omni", note: "Narrow vertical beam: close-in coverage below the tower can be weaker than shown." },
  col3: { label: "Fiberglass collinear, 3 dBd", gain: 5.1, group: "Base: vertical omni" },
  col6: { label: "Fiberglass collinear, 6 dBd", gain: 8.1, group: "Base: vertical omni", note: "Narrow vertical beam: close-in coverage below the tower can be weaker than shown." },
  col9: { label: "Fiberglass collinear, 9 dBd (UHF)", gain: 11.1, group: "Base: vertical omni", note: "Very narrow vertical beam; usually needs downtilt. Close-in coverage can be weaker than shown." },
  dbbase: { label: "Dual-band base vertical, about 1.7 m", gains: [4.5, 7.2], group: "Base: vertical omni" },
  dbbasel: { label: "Dual-band base vertical, about 5 m", gains: [8.3, 11.7], group: "Base: vertical omni", note: "Vendor figures; narrow vertical beam, so close-in coverage can be weaker than shown." },
  halo: { label: "Halo / squalo", gain: -1, group: "Base: horizontal omni (SSB / weak signal)", note: "Horizontally polarized: set Polarization to Horizontal on the Study tab." },
  bigwheel: { label: "Big Wheel / stacked loops", gain: 3, group: "Base: horizontal omni (SSB / weak signal)", note: "Horizontally polarized: set Polarization to Horizontal on the Study tab." },
  yagi3: { label: "Yagi, 3-element", gain: 7.5, bw: 70, fb: 15, group: "Directional" },
  yagi5: { label: "Yagi, 5-element", gain: 9.5, bw: 55, fb: 18, group: "Directional" },
  yagi7: { label: "Yagi, 7-element", gain: 11, bw: 45, fb: 20, group: "Directional" },
  yagi11: { label: "Yagi, 11-element (long boom)", gain: 13.5, bw: 34, fb: 22, group: "Directional" },
  moxon: { label: "Moxon (2-element)", gain: 6, bw: 75, fb: 25, group: "Directional", note: "Unusually clean rear: good for rejecting a station behind you." },
  quad2: { label: "Cubical quad, 2-element", gain: 7.5, bw: 65, fb: 20, group: "Directional" },
  quad4: { label: "Cubical quad, 4-element", gain: 10.5, bw: 50, fb: 22, group: "Directional" },
  lpda: { label: "Log-periodic (wideband)", gain: 7, bw: 70, fb: 18, group: "Directional" },
  corner: { label: "Corner reflector", gain: 10, bw: 60, fb: 20, group: "Directional" },
  panel90: { label: "Panel, 90° (VHF/UHF land mobile)", gain: 10, bw: 90, fb: 25, group: "Directional" },
  panel120: { label: "Panel, 120° (VHF/UHF land mobile)", gain: 8.5, bw: 120, fb: 22, group: "Directional" },
  sector60: { label: "Sector, 60° (2.4 / 5 GHz)", gain: 19, bw: 60, fb: 25, group: "Microwave / data" },
  sector90: { label: "Sector, 90° (2.4 / 5 GHz)", gain: 17, bw: 90, fb: 25, group: "Microwave / data" },
  sector120: { label: "Sector, 120° (2.4 / 5 GHz)", gain: 15, bw: 120, fb: 20, group: "Microwave / data" },
  dish: { label: "Dish / grid (microwave links)", gain: 24, bw: 10, fb: 30, group: "Microwave / data" },
};
// A preset's gain at a frequency: dual-band ones use their 2 m figure below 300 MHz, 70 cm above.
const antGain = (a, f) => (a?.gains ? a.gains[(f ?? 146) < 300 ? 0 : 1] : a?.gain);
