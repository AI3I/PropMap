"use strict";
// Frequency presets: [group, label, MHz, lo, hi, note]. lo/hi let a typed frequency find its band.
// ITM (Longley-Rice) is only valid 20 MHz – 20 GHz; entries outside that are listed but disabled.
const BANDS = [
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "160 m", 1.9, 1.8, 2.0],
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "80 m", 3.9, 3.5, 4.0],
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "60 m", 5.357, 5.3305, 5.405],
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "40 m", 7.2, 7.0, 7.3],
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "30 m", 10.125, 10.1, 10.15],
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "20 m", 14.2, 14.0, 14.35],
  ["Amateur — HF (below 20 MHz: skywave, not modelled)", "17 m", 18.12, 18.068, 18.168],
  ["Amateur — HF / 6 m", "15 m", 21.3, 21.0, 21.45, "ground wave only"],
  ["Amateur — HF / 6 m", "12 m", 24.95, 24.89, 24.99, "ground wave only"],
  ["Amateur — HF / 6 m", "10 m FM", 29.6, 28.0, 29.7, "29.600 FM calling"],
  ["Amateur — HF / 6 m", "6 m FM", 52.525, 50.0, 54.0, "52.525 FM calling"],
  ["Amateur — VHF / UHF", "2 m FM", 146.52, 144.0, 148.0, "146.520 simplex calling"],
  ["Amateur — VHF / UHF", "2 m APRS", 144.39, 144.389, 144.391, "North America APRS"],
  ["Amateur — VHF / UHF", "1.25 m", 223.5, 222.0, 225.0, "223.500 simplex calling"],
  ["Amateur — VHF / UHF", "70 cm FM", 446.0, 420.0, 450.0, "446.000 simplex calling"],
  ["Amateur — microwave", "33 cm", 915.0, 902.0, 928.0],
  ["Amateur — microwave", "23 cm", 1294.5, 1240.0, 1300.0, "1294.500 FM calling"],
  ["Amateur — microwave", "13 cm", 2440.0, 2300.0, 2450.0, "AREDN / mesh"],
  ["Amateur — microwave", "9 cm", 3400.0, 3300.0, 3500.0, "no longer an amateur band in the US"],
  ["Amateur — microwave", "5 cm", 5800.0, 5650.0, 5925.0, "AREDN / mesh"],
  ["Amateur — microwave", "3 cm", 10368.0, 10000.0, 10500.0],
  ["Amateur — microwave", "1.2 cm", 24192.0, 24000.0, 24250.0, "above the 20 GHz ITM limit"],
  ["Personal radio", "CB ch 19", 27.185, 26.96, 27.41, "4 W AM / 12 W PEP SSB"],
  ["Personal radio", "CB ch 9 (emergency)", 27.065, 27.065, 27.065, "4 W AM"],
  ["Personal radio", "FRS ch 1", 462.5625, 462.5625, 462.5625, "2 W"],
  ["Personal radio", "GMRS ch 20 (462.675)", 462.675, 462.55, 462.725, "up to 50 W"],
  ["Personal radio", "GMRS repeater input", 467.675, 467.55, 467.725, "up to 50 W"],
  ["Personal radio", "MURS ch 1", 151.82, 151.82, 151.94, "2 W"],
  ["Personal radio", "MURS ch 4 / 5", 154.57, 154.57, 154.6, "2 W"],
  ["Other services", "Marine VHF ch 16", 156.8, 156.0, 162.025, "25 W"],
  ["Other services", "NOAA Weather Radio", 162.55, 162.4, 162.55],
  ["Other services", "Airband (121.5)", 121.5, 118.0, 137.0],
].map(([group, name, mhz, lo, hi, note]) => ({ group, name, mhz, lo, hi, note: note || "", ok: mhz >= 20 && mhz <= 20000 }));

// Narrowest band containing f wins (so 144.390 picks APRS, not 2 m FM).
function bandFor(f) {
  let best = -1;
  BANDS.forEach((b, i) => { if (f >= b.lo - 1e-6 && f <= b.hi + 1e-6 && (best < 0 || b.hi - b.lo < BANDS[best].hi - BANDS[best].lo)) best = i; });
  return best;
}

// Pair a <select> with a MHz <input>: picking a band fills the input, typing selects the band.
function bindBandPicker(select, input, { allowBlank = false, blankLabel = "Use network frequency" } = {}) {
  const groups = {};
  BANDS.forEach((b, i) => (groups[b.group] ||= []).push([b, i]));
  select.innerHTML = (allowBlank ? `<option value="blank">${blankLabel}</option>` : "") + `<option value="custom">Custom frequency</option>` +
    Object.entries(groups).map(([g, list]) => `<optgroup label="${g}">${list.map(([b, i]) =>
      `<option value="${i}" ${b.ok ? "" : "disabled"}>${b.name} — ${b.mhz.toFixed(b.mhz < 100 ? 3 : 4).replace(/0+$/, "").replace(/\.$/, "")} MHz${b.note ? ` · ${b.note}` : ""}</option>`).join("")}</optgroup>`).join("");
  const sync = () => {
    const f = parseFloat(input.value);
    if (isNaN(f)) { select.value = allowBlank ? "blank" : "custom"; return; }
    const i = bandFor(f);
    select.value = i >= 0 && BANDS[i].ok ? String(i) : "custom";
  };
  select.addEventListener("change", () => {
    if (select.value === "blank") input.value = "";
    else if (select.value !== "custom") input.value = BANDS[+select.value].mhz;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  input.addEventListener("input", sync);
  input.addEventListener("change", sync);
  return sync;
}
