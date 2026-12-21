const mhz4 = (f) => (f == null || f === "" || isNaN(+f) ? "" : (+f).toFixed(4));
"use strict";
// Printable report for one study: /static/report.html?id=<study>&mode=<view>&units=imperial|metric
const P = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const imp = P.get("units") !== "metric";
const FT = 3.28084, MI = 0.621371, MI2 = 0.386102;
const trim = (v, d) => String(+(+v).toFixed(d));
const fmtLen = (m) => (m == null ? "—" : imp ? `${trim(m * FT, 0)} ft` : `${trim(m, 1)} m`);
const fmtDist = (km, d = 1) => (imp ? `${trim(km * MI, d)} mi` : `${trim(km, d)} km`);
const fmtArea = (k) => (imp ? `${Math.round(k * MI2).toLocaleString()} mi²` : `${Math.round(k).toLocaleString()} km²`);
function maidenhead(lat, lon) {
  let x = lon + 180, y = lat + 90;
  let o = String.fromCharCode(65 + Math.floor(x / 20), 65 + Math.floor(y / 10)); x %= 20; y %= 10;
  o += Math.floor(x / 2) + "" + Math.floor(y); x %= 2; y %= 1;
  return o + String.fromCharCode(97 + Math.floor(x * 12), 97 + Math.floor(y * 24));
}
const CLIMATES = { 1: "Equatorial", 2: "Continental subtropical", 3: "Maritime subtropical", 4: "Desert", 5: "Continental temperate", 6: "Maritime temperate (land)", 7: "Maritime temperate (sea)" };

(async () => {
  const id = P.get("id"), mode = P.get("mode") || "signal";
  const r = await fetch(`/api/coverage/${encodeURIComponent(id)}`);
  if (!r.ok) { document.querySelector(".page").innerHTML = "<p>This study has expired. Run it again in PropMap, then open the report.</p>"; return; }
  const st = await r.json();
  const names = st.site_details.map((s) => s.name).join(", ");
  $("#title").textContent = `Coverage: ${names}`;
  document.title = `PropMap: ${names}`;
  $("#when").textContent = new Date(st.created * 1000).toLocaleString();
  const edge = (km) => km >= st.radius_km * 0.97;
  const range = (km) => (edge(km) ? `${fmtDist(st.radius_km, 0)}+` : fmtDist(km));
  const cell = (ck, mk) => st.matrix.find((x) => x.class === ck && x.mode === mk);

  // map
  const map = L.map("map", { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
  L.imageOverlay(`/api/coverage/${id}.png?mode=${encodeURIComponent(mode)}`, st.bounds, { opacity: 0.6 }).addTo(map);
  map.fitBounds(st.bounds);
  for (const s of st.site_details) {
    L.circleMarker([s.lat, s.lon], { radius: 7, color: "#fff", weight: 3, fillColor: s.color || "#e6194b", fillOpacity: 1 })
      .bindTooltip(esc(s.name), { permanent: true, direction: "top", offset: [0, -8] }).addTo(map);
  }
  let viewName = "Signal level";
  if (mode === "best") viewName = "Strongest site";
  else if (mode === "overlap") viewName = "How many sites reach each spot";
  else if (mode.startsWith("cm:")) {
    const [, ck, mk] = mode.split(":");
    const c = st.classes.find((k) => k.key === ck), m = st.modes.find((k) => k.key === mk), x = cell(ck, mk);
    viewName = `${c.name} · ${m.name}`;
    for (const s of st.site_details) {
      for (const [km, color, dash, kind] of [[x.usable_km, "#ff1493", "10 7", "usable"], [x.solid_km, "#ff1493", null, "reliable"]]) {
        if (km < 0.3) continue;
        L.circle([s.lat, s.lon], { radius: km * 1000, fill: false, color, weight: 2.5, dashArray: dash }).addTo(map);
        L.tooltip({ permanent: true, direction: "center", className: "ring-label" }).setLatLng([s.lat + km / 111.2, s.lon]).setContent(`${kind} ${range(km)}`).addTo(map);
      }
    }
  }
  $("#map-title").textContent = `Coverage: ${viewName}`;
  const leg = await (await fetch(`/api/coverage/${id}/legend?mode=${encodeURIComponent(mode)}`)).json();
  $("#legend").innerHTML = leg.map((l) => `<span><i style="background:${esc(l.color)}"></i>${esc(l.label)}${l.sub ? ` <span class="small">${esc(l.sub)}</span>` : ""}</span>`).join("");

  // verdict + matrix
  $("#verdict").innerHTML = st.classes.map((c) => {
    // one phrase per mode in the study (data studies: fastest and slowest rate)
    const ms = st.modes.length <= 3 ? st.modes
      : [...st.modes].sort((a, b) => b.required_dbm - a.required_dbm).filter((m, i, arr) => i === 0 || i === arr.length - 1);
    const bits = ms.map((m) => { const x = cell(c.key, m.key);
      return !x ? "" : x.solid_km > 0.3 ? `${esc(m.name)} reliable to <b>${range(x.solid_km)}</b>, usable to ${range(x.usable_km)}`
        : x.usable_km > 0.3 ? `${esc(m.name)} usable to ${range(x.usable_km)} (not reliable)` : `${esc(m.name)} not usable`; }).filter(Boolean);
    return `<div><b>${esc(c.name)}</b> (${esc(c.power_w)} W, ${esc(c.gain_dbi)} dBi, ${fmtLen(c.height_m)}): ${bits.join("; ")}.</div>`;
  }).join("");
  $("#matrix").innerHTML = `<thead><tr><th>Mode</th>${st.classes.map((c) => `<th>${esc(c.name)}</th>`).join("")}</tr></thead><tbody>` +
    st.modes.map((m) => `<tr><td>${esc(m.name)} <span class="small">(${esc(m.required_dbm)} dBm)</span></td>${st.classes.map((c) => {
      const x = cell(c.key, m.key);
      return `<td><b>${x.solid_km > 0.3 ? range(x.solid_km) : "not reliable"}</b><br><span class="small">${x.usable_km > 0.3 ? `usable ${range(x.usable_km)}` : "not usable"}</span></td>`;
    }).join("")}</tr>`).join("") + "</tbody>";

  // sites
  $("#sites").innerHTML = `<thead><tr><th>Name</th><th>Location</th><th>Antenna</th><th>Power</th><th>Gain / loss</th><th>Frequency</th></tr></thead><tbody>` +
    st.site_details.map((s) => `<tr><td>${esc(s.name)}</td><td>${(+s.lat).toFixed(5)}, ${(+s.lon).toFixed(5)}<br><span class="small">${maidenhead(+s.lat, +s.lon)}</span></td><td>${fmtLen(s.height_m)} AGL${+s.bw ? `, ${esc(s.az)}° / ${esc(s.bw)}° beam` : ""}</td>
      <td>${esc(s.power_w)} W</td><td>${esc(s.gain_dbi ?? 0)} dBi / ${esc(s.loss_db ?? 0)} dB${s.duplex && !s.rx_site && +s.duplexer_db ? `<br><span class="small">duplexer ${esc(s.duplexer_db)} dB</span>` : ""}</td>
      <td>${mhz4(s.freq_mhz || st.model.freq_mhz)} MHz${s.duplex ? `<br><span class="small">input ${mhz4(s.input_mhz)} MHz${s.rx_site ? `, received at ${esc(s.rx_site.name)} (${fmtLen(s.rx_site.height_m)})` : ""}</span>` : ""}</td></tr>`).join("") + "</tbody>";

  // settings
  const m = st.model, e = st.env || {};
  const rows = [
    ["Frequency", `${mhz4(m.freq_mhz)} MHz`], ["Study radius", fmtDist(st.radius_km, 0)],
    ["Climate", CLIMATES[m.climate] || m.climate], ["Polarization", +m.pol ? "Vertical" : "Horizontal"],
    ["Trees & buildings", e.clutter_label || "—"], ["Noise", `${e.noise_label || "—"}${e.noise_db ? ` (+${e.noise_db} dB)` : ""}`],
    ["Reliability", `${m.time}% time, ${m.location}% locations, ${m.situation}% situations`],
    ["Receiver (signal map)", `${fmtLen(st.rx.height_m)}, threshold ${st.rx.threshold_dbm} dBm`],
    ["Area above threshold", fmtArea(st.covered_km2)], ["Resolution", `${fmtLen(st.resolution_m)} cells`],
  ];
  if (st.coord) rows.push(...st.coord.contours.map((k) => [`${k.label} contour (${k.dbu} dBµV/m)`,
    `${fmtArea(k.area_km2)}, typical ${fmtDist(k.typical_km, 0)}, farthest ${k.edge ? fmtDist(st.radius_km, 0) + "+" : fmtDist(k.far_km, 0)}`]));
  $("#settings").innerHTML = rows.map(([k, v]) => `<div><span class="small">${esc(k)}</span><br>${esc(v)}</div>`).join("");
})();
