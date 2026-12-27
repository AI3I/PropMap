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
  // Frame where the coverage is, not the whole study square: out to where the best station type is
  // still usable (an Auto radius, and scattered fringe spots, run well past that), around every
  // site, at quarter zoom steps.
  const map = L.map("map", { zoomControl: false, attributionControl: true, scrollWheelZoom: false, zoomSnap: 0.25 });
  // base maps as in PropMap (it passes the one in use, and whether place names were on)
  const BASES = {
    Plain: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 16, attribution: "Base © Esri, HERE, Garmin, © OpenStreetMap contributors" }),
    Streets: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }),
    Topographic: L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)" }),
    Satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" }),
  };
  map.createPane("placeNames"); map.getPane("placeNames").style.zIndex = 420; map.getPane("placeNames").style.pointerEvents = "none";
  const placeNames = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    { pane: "placeNames", maxZoom: 19, attribution: "Labels © Esri" });
  let base = BASES[P.get("base")] ? P.get("base") : "Topographic";
  BASES[base].addTo(map);
  if (P.get("places") === "1") placeNames.addTo(map);
  L.imageOverlay(`/api/coverage/${id}.png?mode=${encodeURIComponent(mode)}`, st.bounds, { opacity: 0.6 }).addTo(map);
  const use = Math.max(0, ...(st.matrix || []).map((x) => +x.usable_km || 0));
  const reach = use > 0 ? Math.min(st.radius_km, use * 1.15) : st.radius_km;
  const frame = L.latLngBounds(st.site_details.map((s) => [s.lat, s.lon]));
  for (const s of st.site_details) {
    const dLat = reach / 111.32, dLon = reach / (111.32 * Math.cos((s.lat * Math.PI) / 180));
    frame.extend([s.lat - dLat, s.lon - dLon]).extend([s.lat + dLat, s.lon + dLon]);
  }
  // The page is as wide on screen as on paper, so printing changes nothing: refitting at print time
  // would rezoom and print before the new map tiles arrived (a blank base map).
  map.fitBounds(frame, { padding: [12, 12] });
  // Paper size and orientation: the page is laid out on screen at the printed size (so printing
  // changes nothing, and the map's tiles are loaded first) and the print dialog is told the sheet.
  // Content area = the sheet less the browsers' default half-inch margins, at 96 px an inch.
  const PAPER = { letter: [8.5, 11], a4: [8.27, 11.69], legal: [8.5, 14] };
  const layout = (paper, o) => {
    const [w, h] = PAPER[paper] || PAPER.letter;
    const [cw, ch] = (o === "landscape" ? [h, w] : [w, h]).map((x) => Math.floor((x - 1) * 96) - 24);
    const side = o === "landscape" && cw / ch > 1.6;            // wide sheet (Legal sideways): keys beside the map
    const mapH = o === "landscape" ? ch - (side ? 70 : 128)      // page 1 is the map: less the title, and the key strip
      : Math.round(480 + Math.max(0, ch - 1010) * 0.8);          // portrait: Letter / A4 480 px, Legal taller
    document.documentElement.style.setProperty("--page-w", cw + "px");
    document.documentElement.style.setProperty("--map-h", Math.max(360, mapH) + "px");
    document.body.classList.toggle("landscape", o === "landscape");
    document.body.classList.toggle("side-keys", side);
    $("#page-size").textContent = `@page { size: ${paper === "a4" ? "A4" : paper} ${o}; }`;
    $("#paper").value = paper; $("#orient").value = o;
    try { localStorage.setItem("propmap.report.page", JSON.stringify([paper, o])); } catch { /* private mode */ }
    map.invalidateSize(); map.fitBounds(frame, { padding: [12, 12] });
  };
  $("#paper").addEventListener("change", () => layout($("#paper").value, $("#orient").value));
  $("#orient").addEventListener("change", () => layout($("#paper").value, $("#orient").value));
  let saved = null; try { saved = JSON.parse(localStorage.getItem("propmap.report.page") || "null"); } catch { /* none */ }
  if (!saved) { try { saved = ["letter", localStorage.getItem("propmap.report.orient") || "portrait"]; } catch { saved = ["letter", "portrait"]; } }
  layout(...saved);
  // small dots, numbered when there are several; the names go in a key under the map, not over the coverage
  const many = st.site_details.length > 1;
  st.site_details.forEach((s, i) => {
    L.circleMarker([s.lat, s.lon], { radius: many ? 6 : 5, color: "#fff", weight: 2, fillColor: s.color || "#e6194b", fillOpacity: 1 }).addTo(map);
    if (many) L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "site-num", html: String(i + 1), iconSize: [12, 12] }), interactive: false }).addTo(map);
  });
  const key = $("#site-key");
  key.innerHTML = st.site_details.map((s, i) => `<span><i style="background:${esc(s.color || "#e6194b")}"></i>${many ? `${i + 1}. ` : ""}${esc(s.name)} <small>${s.lat.toFixed(5)}, ${s.lon.toFixed(5)} · ${maidenhead(s.lat, s.lon)}</small></span>`).join("");
  let viewName = "Signal level";
  if (mode === "best") viewName = "Strongest site";
  else if (mode === "overlap") viewName = "How many sites reach each spot";
  else if (mode.startsWith("cm:")) {
    const [, ck, mk] = mode.split(":");
    const c = st.classes.find((k) => k.key === ck), m = st.modes.find((k) => k.key === mk), x = cell(ck, mk);
    viewName = `${c.name} · ${m.name}`;
  }
  $("#map-title").textContent = `Coverage: ${viewName}`;

  // Coverage outlines, as in PropMap's Results: per station type x mode, reliable (solid) and usable
  // (dashed), traced by the server. Ticked here on screen (starting with what was on in PropMap);
  // the printout shows the lines that are on and a key, not the switches.
  const RING_COLORS = ["#ff1493", "#8f00ff", "#00c3ff", "#e00000", "#1a1aff", "#d500f9", "#111111", "#00e5c0",
    "#ff66cc", "#5c00b8", "#0077ff", "#ff2a55", "#b000b5", "#7a5cff", "#c2185b", "#00a3a3"];
  const pairs = st.classes.flatMap((c) => st.modes.map((m) => [c, m]));
  const want = new Set((P.get("rings") || "").split(",").filter(Boolean));
  const contours = new Map(), drawn = new Map();
  const colorOf = (i) => RING_COLORS[i % RING_COLORS.length];
  async function showLine(c, m, kind, color, on) {
    const k = `${c.key}|${m.key}|${kind}`;
    if (!on) { drawn.get(k)?.remove(); drawn.delete(k); return outlineKey(); }
    if (drawn.has(k)) return;
    const pk = `${c.key}|${m.key}`;
    if (!contours.has(pk)) {
      const r = await fetch(`/api/coverage/${encodeURIComponent(id)}/contours?cls=${encodeURIComponent(c.key)}&mode=${encodeURIComponent(m.key)}`);
      contours.set(pk, r.ok ? await r.json() : {});
    }
    const lines = contours.get(pk)[kind];
    const g = L.layerGroup();
    if (lines?.length) {
      const style = kind === "usable" ? { color, weight: 3, dashArray: "9 7", lineCap: "butt" } : { color, weight: 3.5 };
      L.polyline(lines, { interactive: false, color: "#fff", weight: style.weight + 3, opacity: 1, smoothFactor: 1.5 }).addTo(g);
      L.polyline(lines, { interactive: false, smoothFactor: 1.5, ...style }).addTo(g);
    }
    drawn.set(k, g.addTo(map));
    outlineKey();
  }
  function outlineKey() {
    $("#outline-key").innerHTML = pairs.flatMap(([c, m], i) => ["reliable", "usable"].filter((kind) => drawn.has(`${c.key}|${m.key}|${kind}`))
      .map((kind) => `<span><i class="sw ${kind}" style="--c:${colorOf(i)}"></i>${esc(c.name)} · ${esc(m.name)} · ${kind}</span>`)).join("");
  }
  $("#outline-ctl").innerHTML = `<div class="map-pick">Base map <select id="base-pick">${Object.keys(BASES).map((k) => `<option${k === base ? " selected" : ""}>${k}</option>`).join("")}</select>
    <label><input type="checkbox" id="places-pick"${map.hasLayer(placeNames) ? " checked" : ""}> Place names above coverage</label></div>
    <details${want.size ? " open" : ""}><summary>Coverage outlines (tick to draw; only the lines show when printed)</summary>
    <table><thead><tr><th></th><th>Reliable</th><th>Usable</th></tr></thead><tbody>${pairs.map(([c, m], i) => `<tr><td><i class="sw" style="--c:${colorOf(i)}"></i>${esc(c.name)} · ${esc(m.name)}</td>` +
      ["reliable", "usable"].map((kind) => `<td><input type="checkbox" data-i="${i}" data-k="${kind}"${want.has(`${c.key}|${m.key}|${kind}`) ? " checked" : ""}></td>`).join("") + "</tr>").join("")}</tbody></table></details>`;
  $("#outline-ctl").addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "base-pick") { BASES[base].remove(); base = t.value; BASES[base].addTo(map); return; }
    if (t.id === "places-pick") { t.checked ? placeNames.addTo(map) : placeNames.remove(); return; }
    if (!t.dataset.k) return;
    const [c, m] = pairs[+t.dataset.i];
    showLine(c, m, t.dataset.k, colorOf(+t.dataset.i), t.checked);
  });
  $("#outline-ctl").querySelectorAll("input[data-k]:checked").forEach((t) => { const [c, m] = pairs[+t.dataset.i]; showLine(c, m, t.dataset.k, colorOf(+t.dataset.i), true); });
  const leg = await (await fetch(`/api/coverage/${id}/legend?mode=${encodeURIComponent(mode)}`)).json();
  $("#legend").innerHTML = leg.map((l) => `<span><i style="background:${esc(l.color)}"></i>${esc(l.label)}${l.sub ? ` <span class="small">${esc(l.sub)}</span>` : ""}</span>`).join("");

  // coverage table
  // one table: station types across (with their power, gain and height), modes down
  $("#matrix").innerHTML = `<thead><tr><th>Mode</th>${st.classes.map((c) => `<th>${esc(c.name)}<br><span class="small">${esc(c.power_w)} W · ${esc(c.gain_dbi)} dBi · ${fmtLen(c.height_m)}</span></th>`).join("")}</tr></thead><tbody>` +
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
