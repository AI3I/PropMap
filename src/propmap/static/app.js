"use strict";
// PropMap frontend: Leaflet map, saved sites, coverage overlay, path profiles.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = null) => (v === "" || v == null || isNaN(+v) ? d : +v);
// ---- units: everything is stored/sent in metric; converted only at the UI edge
const FT = 3.28084, MI = 0.621371, MI2 = 0.386102;
let units = localStorage.getItem("propmap.units") || "imperial";
let autoRadius = true;   // radius "Auto": the server probes far out first and sizes the study to where usable coverage ends
const APRS_MODES = ["aprs", "pkt1200", "pkt9600"];
// Modes each study type rates: voice for repeaters and simplex, APRS / packet for packet nodes
// (data links rate all their data-rate tiers). Thresholds are in Settings → Modes. Which modes
// get range rings is chosen afterwards, on the Results tab.
const STUDY_MODES = { repeater: ["fm", "digital"], simplex: ["fm", "digital"], aprs: APRS_MODES };
const imp = () => units === "imperial";
const trim = (v, d) => String(+(+v).toFixed(d));
const fmtLen = (m, d = 0) => (m == null ? "—" : imp() ? `${trim(m * FT, d)} ft` : `${trim(m, d)} m`);
const fmtDist = (km, d = 2) => (km == null ? "—" : imp() ? `${trim(km * MI, d)} mi` : `${trim(km, d)} km`);
const fmtArea = (km2) => (imp() ? `${(+(km2 * MI2).toFixed(1)).toLocaleString()} mi²` : `${(+km2.toFixed(1)).toLocaleString()} km²`);
const both = (m) => (imp() ? `${trim(m * FT, 0)} ft (${trim(m, 0)} m)` : `${trim(m, 0)} m (${trim(m * FT, 0)} ft)`);
function inMetric(el) {               // displayed input value -> meters / km
  const v = num(el.value); if (v == null) return null;
  return el.dataset.u === "len" ? (imp() ? v / FT : v) : (imp() ? v / MI : v);
}
function setMetric(el, v) {           // meters / km -> displayed input value
  if (v == null || v === "") { el.value = ""; return; }
  const d = el.dataset.u === "len" ? (imp() ? v * FT : v) : (imp() ? v * MI : v);
  el.value = trim(d, el.dataset.u === "len" ? 1 : 2);
}
function unitLabels() {
  document.querySelectorAll(".u-len").forEach((e) => (e.textContent = imp() ? "ft" : "m"));
  document.querySelectorAll(".u-dist").forEach((e) => (e.textContent = imp() ? "mi" : "km"));
  if (typeof resPicks === "function") resPicks();
  document.querySelectorAll("#units button").forEach((b) => b.classList.toggle("on", b.dataset.u === units));
}
function setUnits(u) {
  if (u === units) return;
  const vals = [...document.querySelectorAll("input[data-u]")].map((el) => [el, inMetric(el)]);
  units = u; localStorage.setItem("propmap.units", u);
  vals.forEach(([el, v]) => setMetric(el, v));
  unitLabels(); renderSites(); renderRadios(); radiusPicks(); coordHint();
  if (study) renderSummary();
  if (pf.data && !$("#drawer").hidden) { drawProfile(); profileStats(); }
}
document.querySelectorAll("#units button").forEach((b) => (b.onclick = () => setUnits(b.dataset.u)));

// TIA TSB-88.1-D Table A-1 (mirrors lmr.py): static Cs/N at reference sensitivity, faded Cf/N per DAQ.
const LMR_TECH = {
  fm25: { name: "Analog FM ±5 kHz (wide)", cs: 4.0, cf: { 3: 17.0, 3.4: 20.0, 4: 27.0 } },
  fm12: { name: "Analog FM ±2.5 kHz (narrow)", cs: 7.0, cf: { 3: 23.0, 3.4: 26.0, 4: 33.0 } },
  dmr: { name: "DMR (AMBE+2)", cs: 5.3, cf: { 3: 14.3, 3.4: 15.6, 4: 19.4 } },
  p25: { name: "P25 Phase 1 C4FM", cs: 7.6, cf: { 3: 16.5, 3.4: 17.7, 4: 21.2 } },
  nxdn: { name: "NXDN 9.6 kb/s", cs: 7.0, cf: { 3: 15.5, 3.4: 16.7, 4: 19.9 } },
};
const curDaq = () => +($("#q-daq")?.value || 3);
const fptOf = (tech, ref, daq = curDaq()) => { const t = LMR_TECH[tech]; return +(ref - t.cs + t.cf[daq]).toFixed(1); };
const PALETTE = ["#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#42d4f4", "#f032e6", "#9a6324", "#469990", "#808000"];

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && url !== "/api/me/password") { location.replace("/"); throw new Error("signed out"); }   // session ended: back to sign-in
  if (!r.ok) {
    let msg = r.statusText;
    try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    const err = new Error(msg); err.status = r.status;
    if (r.status === 404 && /^\/api\/coverage\/[^/]+(\/|\.)/.test(url)) studyGone();
    throw err;
  }
  return r.json();
}

let statusTimer;
function status(msg, kind = "", ms = 0) {
  const el = $("#status");
  clearInterval(busyTick);
  el.textContent = msg; el.className = kind; el.style.display = msg ? "block" : "none";
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (el.style.display = "none"), ms);
}

// Busy status: amber, shimmering, with a running clock. Each kind of job remembers its last few
// run times in this browser, so the next one can say "of about 0:50" and fill a bar toward it.
let busyTick, busyJob = null;
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function busy(msg, key, estimate = null) {
  const times = JSON.parse(localStorage.getItem("propmap.timing") || "{}")[key] || [];
  const est = estimate ?? (times.length ? times.reduce((a, b) => a + b, 0) / times.length : null);
  status(""); const el = $("#status");
  el.className = "busy"; el.style.display = "block";
  el.innerHTML = `<span class="busy-msg"></span> <span class="busy-t"></span><i class="busy-bar"><b></b></i>`;
  el.querySelector(".busy-msg").textContent = msg;
  busyJob = { key, t0: performance.now() };
  const tick = () => {
    const t = (performance.now() - busyJob.t0) / 1000;
    el.querySelector(".busy-t").textContent = est ? (t > est * 1.3 ? `${mmss(t)}, longer than usual` : `${mmss(t)} of about ${mmss(est)}`) : mmss(t);
    const bar = el.querySelector(".busy-bar b");
    if (est) { bar.style.width = `${Math.min(95, (t / est) * 100)}%`; el.classList.add("est"); }
  };
  tick(); busyTick = setInterval(tick, 500);
}
function busyDone(ok = true) {   // record the time (only for jobs that finished) and stop the clock
  clearInterval(busyTick);
  if (ok && busyJob) {
    const all = JSON.parse(localStorage.getItem("propmap.timing") || "{}");
    all[busyJob.key] = [...(all[busyJob.key] || []), (performance.now() - busyJob.t0) / 1000].slice(-4);
    localStorage.setItem("propmap.timing", JSON.stringify(all));
  }
  busyJob = null;
}

// ---------------------------------------------------------------- map
const map = L.map("map", { zoomControl: true, preferCanvas: true, doubleClickZoom: false }).setView([39.5, -98], 4);
const bases = {
  "Topographic": L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)" }),
  "Streets": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }),
  "Satellite": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" }),
};
bases.Topographic.addTo(map);
// Place names drawn above the coverage map (labels-only tiles), so towns stay readable at any opacity;
// the outlines go above both. Panes: coverage image 400, place names 420, outlines 440, pins 600.
map.createPane("coverage"); map.getPane("coverage").style.zIndex = 400; map.getPane("coverage").style.pointerEvents = "none";
map.createPane("placeNames"); map.getPane("placeNames").style.zIndex = 420; map.getPane("placeNames").style.pointerEvents = "none";
map.createPane("outlines"); map.getPane("outlines").style.zIndex = 440; map.getPane("outlines").style.pointerEvents = "none";
// Outlines use SVG, not the map's canvas: canvas lines added after their layer is switched on (the
// outline data arrives a moment later) weren't painted until the map moved.
const outlineRenderer = L.svg({ pane: "outlines" });
const placeNames = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
  { pane: "placeNames", maxZoom: 19, attribution: "Labels © Esri" }).addTo(map);
const otherPins = L.layerGroup().addTo(map);   // locations that are not the study site
// ---------------------------------------------------------------- Maidenhead grid
function maidenhead(lat, lon, len = 6) {
  let x = Math.min(Math.max(lon + 180, 0), 359.9999999), y = Math.min(Math.max(lat + 90, 0), 179.9999999);
  let out = String.fromCharCode(65 + Math.floor(x / 20), 65 + Math.floor(y / 10));
  x %= 20; y %= 10;
  out += Math.floor(x / 2) + "" + Math.floor(y);
  if (len >= 6) { x %= 2; y %= 1; out += String.fromCharCode(97 + Math.floor(x * 12), 97 + Math.floor(y * 24)); }
  if (len >= 8) { x = (x * 12) % 1; y = (y * 24) % 1; out += Math.floor(x * 10) + "" + Math.floor(y * 10); }
  return out;
}
// Center of a 4, 6 or 8 character locator, or null.
function fromMaidenhead(g) {
  g = String(g || "").trim();
  if (!/^[A-R]{2}[0-9]{2}([A-X]{2}([0-9]{2})?)?$/i.test(g)) return null;
  g = g.toUpperCase();
  let lon = (g.charCodeAt(0) - 65) * 20 - 180 + +g[2] * 2, lat = (g.charCodeAt(1) - 65) * 10 - 90 + +g[3];
  let w = 2, h = 1;
  if (g.length >= 6) { w = 2 / 24; h = 1 / 24; lon += (g.charCodeAt(4) - 65) * w; lat += (g.charCodeAt(5) - 65) * h; }
  if (g.length >= 8) { w /= 10; h /= 10; lon += +g[6] * w; lat += +g[7] * h; }
  return { lat: +(lat + h / 2).toFixed(6), lon: +(lon + w / 2).toFixed(6) };
}
// ---------------------------------------------------------------- place search
// Coordinates and grid squares are read here; anything else goes to /api/geocode (OpenStreetMap).
const searchLayer = L.layerGroup().addTo(map);
function parsePlace(q) {
  const g = fromMaidenhead(q.replace(/\s+/g, ""));
  if (g) return [{ name: `Grid square ${q.trim().toUpperCase()}`, lat: g.lat, lon: g.lon, kind: "grid square", zoom: q.replace(/\s+/g, "").length >= 6 ? 13 : 9 }];
  const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) return [{ name: `${(+m[1]).toFixed(5)}, ${(+m[2]).toFixed(5)}`, lat: +m[1], lon: +m[2], kind: "coordinates", zoom: 14 }];
  return null;
}
// "200, South Jefferson Street, Kittanning, ..." -> "200 South Jefferson Street" + the rest
function placeParts(name) {
  const parts = name.split(",").map((x) => x.trim());
  const n = /^\d+[A-Za-z]?$/.test(parts[0]) && parts.length > 1 ? 2 : 1;
  return [parts.slice(0, n).join(" "), parts.slice(n).join(", ")];
}
function showPlace(p) {
  $("#search-res").hidden = true;
  searchLayer.clearLayers();
  if (p.bbox && !p.zoom) map.fitBounds([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]], { maxZoom: 15 });
  else map.setView([p.lat, p.lon], p.zoom || 13);
  const short = placeParts(p.name)[0];
  const m = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: `<div class="search-dot"></div>` }), zIndexOffset: 900 }).addTo(searchLayer);
  m.bindPopup(() => {
    const d = document.createElement("div");
    d.innerHTML = `<b>${esc(short)}</b><br><span class="meta">${esc(p.name)}</span><br>${p.lat.toFixed(5)}, ${p.lon.toFixed(5)} · ${maidenhead(p.lat, p.lon)}
      <div class="popup-actions"><button data-a="pin">＋ Pin here</button><button data-a="clear">✕ Clear search marker</button></div>`;
    d.querySelector('[data-a="pin"]').onclick = () => { m.closePopup(); searchLayer.clearLayers(); openEditor({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), name: p.kind === "coordinates" || p.kind === "grid square" ? "" : short }); };
    d.querySelector('[data-a="clear"]').onclick = () => searchLayer.clearLayers();
    return d;
  }).openPopup();
}
$("#search").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("#search-q").value.trim(), box = $("#search-res");
  if (!q) return;
  let res = parsePlace(q);
  if (!res) {
    box.hidden = false; box.innerHTML = `<div class="sr-note">Searching…</div>`;
    try { res = await api("GET", `/api/geocode?q=${encodeURIComponent(q)}`); }
    catch (err) { box.innerHTML = `<div class="sr-note bad">${esc(err.message)}</div>`; return; }
  }
  if (!res.length) { box.hidden = false; box.innerHTML = `<div class="sr-note">Nothing found for “${esc(q)}”.</div>`; return; }
  if (res.length === 1) { showPlace(res[0]); return; }
  box.hidden = false;
  box.innerHTML = res.map((p, i) => `<button type="button" data-i="${i}"><b>${esc(placeParts(p.name)[0])}</b><span>${esc(placeParts(p.name)[1])}${p.kind ? ` · ${esc(p.kind)}` : ""}</span></button>`).join("") +
    `<div class="sr-note">Search by OpenStreetMap Nominatim</div>`;
  box.querySelectorAll("button").forEach((b) => (b.onclick = () => showPlace(res[+b.dataset.i])));
};
$("#search-q").addEventListener("keydown", (e) => { if (e.key === "Escape") { $("#search-res").hidden = true; e.target.blur(); } });
document.addEventListener("click", (e) => { if (!e.target.closest("#search")) $("#search-res").hidden = true; });

const gridLayer = L.layerGroup();
function drawGrid() {
  gridLayer.clearLayers();
  if (!map.hasLayer(gridLayer)) return;
  const z = map.getZoom(), b = map.getBounds().pad(0.1);
  const [w, h, len] = z >= 12 ? [2 / 24, 1 / 24, 6] : z >= 6 ? [2, 1, 4] : [20, 10, 2];
  const s = Math.max(b.getSouth(), -90), n = Math.min(b.getNorth(), 90), we = Math.max(b.getWest(), -180), e = Math.min(b.getEast(), 180);
  const x0 = Math.floor((we + 180) / w) * w - 180, y0 = Math.floor((s + 90) / h) * h - 90;
  const style = { color: "#7a2bd6", weight: len === 6 ? 0.8 : 1.3, opacity: 0.7, interactive: false };
  for (let x = x0; x <= e; x += w) L.polyline([[s, x], [n, x]], style).addTo(gridLayer);
  for (let y = y0; y <= n; y += h) L.polyline([[y, we], [y, e]], style).addTo(gridLayer);
  const cells = Math.ceil((e - x0) / w) * Math.ceil((n - y0) / h);
  if (cells > 400) return;
  for (let x = x0; x < e; x += w) for (let y = y0; y < n; y += h) {
    const c = [y + h / 2, x + w / 2];
    const lbl = len === 2 ? maidenhead(c[0], c[1], 4).slice(0, 2) : maidenhead(c[0], c[1], len);
    L.marker(c, { interactive: false, keyboard: false, icon: L.divIcon({ className: "grid-label", html: lbl, iconSize: [60, 16], iconAnchor: [30, 8] }) }).addTo(gridLayer);
  }
}
map.on("moveend zoomend overlayadd", drawGrid);
const layersCtl = L.control.layers(bases, { "Place names above coverage": placeNames, "Other locations": otherPins, "Grid squares (Maidenhead)": gridLayer }, { position: "topright", collapsed: false }).addTo(map);
// The layer list opens from the header's Layers button (easy to find) rather than a small map icon.
const layersBox = layersCtl.getContainer();
layersBox.classList.add("layers-panel"); layersBox.hidden = true;
$("#btn-layers").onclick = (e) => {
  e.stopPropagation();
  layersBox.hidden = !layersBox.hidden;
  $("#btn-layers").classList.toggle("active", !layersBox.hidden);
};
document.addEventListener("click", (e) => {
  if (!layersBox.hidden && !e.target.closest(".layers-panel, #btn-layers")) { layersBox.hidden = true; $("#btn-layers").classList.remove("active"); }
});
// Pins for locations that aren't in the study: shown while you pick sites, hidden while a study is on
// the map (unless you turn them on, which is remembered). The study's own sites always show.
const OTHER_KEY = "propmap.otherPinsInStudy";
let pinsQuiet = false;   // Leaflet's layer menu reports our own add/remove as overlay events too
function setOtherPins(on, remember) {
  pinsQuiet = true;
  on ? otherPins.addTo(map) : otherPins.remove();
  pinsQuiet = false;
  if (remember && study) localStorage.setItem(OTHER_KEY, on ? "show" : "hide");
  const cb = $("#other-pins"); if (cb) cb.checked = on;
  layersCtl._update?.();
}
$("#other-pins").addEventListener("change", (e) => setOtherPins(e.target.checked, true));
const otherPinsForStudy = () => setOtherPins(localStorage.getItem(OTHER_KEY) === "show", false);
map.on("overlayadd overlayremove", (e) => { if (e.layer === otherPins && !pinsQuiet) setOtherPins(e.type === "overlayadd", true); });
L.control.scale({ imperial: true }).addTo(map);
// Extra view buttons under the +/- zoom control.
const ViewControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd() {
    const bar = L.DomUtil.create("div", "leaflet-bar view-ctl");
    const btn = (html, title, fn) => {
      const a = L.DomUtil.create("a", "", bar);
      a.href = "#"; a.innerHTML = html; a.title = title; a.setAttribute("role", "button"); a.setAttribute("aria-label", title);
      L.DomEvent.on(a, "click", (e) => { L.DomEvent.stop(e); if (!a.classList.contains("leaflet-disabled")) fn(); });
      L.DomEvent.disableClickPropagation(a);
      return a;
    };
    btn("⤢", "Show all locations", () => {
      if (sites.length) map.fitBounds(L.latLngBounds(sites.map((s) => [s.lat, s.lon])).pad(0.3), { maxZoom: 13 });
    });
    this.cov = btn("◎", "Zoom to coverage", () => study && map.fitBounds(study.bounds));
    this.cov.classList.add("leaflet-disabled");
    return bar;
  },
});
const viewCtl = new ViewControl().addTo(map);
map.attributionControl.addAttribution("Terrain: AWS Terrain Tiles (USGS 3DEP, SRTM, GMTED) · Model: NTIA ITM");

let sites = [];
let markers = {};
let study = null;
let overlay = null;
let tool = null;            // null | "add" | "profile"
let pf = { a: null, b: null, line: null, pts: [], data: null };

function setTool(t) {
  const prev = tool;
  tool = tool === t ? null : t;
  if (prev === "profile" && tool !== "profile" && pf.a && !pf.b) clearProfilePoints();   // half-placed path
  if (prev === "area" && tool !== "area") clearAreaDraft();
  $("#btn-add").classList.toggle("active", tool === "add");
  $("#btn-profile").classList.toggle("active", tool === "profile");
  $("#btn-spot").classList.toggle("active", tool === "area");
  $("#map").classList.toggle("picking", !!tool);
  if (tool === "area") { clearSpots(); status("Best spot: click one corner of the search area, then the opposite corner (Esc to cancel)", "", 0); }
  else if (tool === "add") status("Click the map to pin a location (or just double-click the map any time)", "", 0);
  else if (tool === "profile") { clearProfilePoints(); status("Click the first end (click a pin or site to use it)", "", 0); }
  else status("");
}
$("#btn-add").onclick = () => setTool("add");
$("#btn-profile").onclick = () => setTool("profile");

// Double-click empty map = drop a pin (double-click zoom is off; wheel, +/- and shift-drag still zoom).
map.on("dblclick", (e) => {
  if (tool === "profile") return;
  if (tool) setTool(null);
  openEditor({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) });
});

map.on("click", (e) => {
  if (tool === "add") { setTool(null); openEditor({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) }); }
  else if (tool === "profile") profileClick({ lat: e.latlng.lat, lon: e.latlng.lng });
  else if (tool === "area") areaClick(e.latlng);
});

// ---------------------------------------------------------------- locations + radios
let radios = [];
// The study site(s): what "Run coverage" computes. One site is the normal case; more can be added for a linked
// system or network. Kept in this browser, not on the server.
let studyIds = JSON.parse(localStorage.getItem("propmap.study") || "[]");
const isTx = (s) => studyIds.includes(s.id);
function setStudy(ids) {
  const newMain = [...new Set(ids)][0];
  if (newMain !== studyIds[0]) { tx.height_m = null; tx.rx_site_id = ""; txSave(); }
  studyIds = [...new Set(ids)].filter((id) => sites.some((s) => s.id === id));
  localStorage.setItem("propmap.study", JSON.stringify(studyIds));
  renderSites(); renderStudySite(); txRender(); staleCheck();
}
// A location is only a place (plus its usual antenna height). The equipment comes from the Study
// tab's Transmitter: a radio profile (template or your own) or details entered there.
const TX_DEFAULT = { src: "profile", radio_id: "", power_w: 50, gain_dbi: 6, loss_db: 2, height_m: null, az: 0, rx_site_id: "" };
let tx = { ...TX_DEFAULT, ...JSON.parse(localStorage.getItem("propmap.tx") || "{}") };
const txRadio = () => (tx.src === "profile" && radios.find((r) => r.id === tx.radio_id)) || null;
// Location + the study's equipment -> the transmitter parameters the server needs. The study site
// (first one) gets the height, azimuth and receive site set on the Study tab; any other location
// (added sites, link ends) uses the same radio at its usual height.
function effSite(s) {
  const main = s.id === studyIds[0];
  const r = txRadio();
  const f = num($("#m-freq").value) ?? r?.freq_mhz ?? 146.52;
  const e = { id: s.id, name: s.name, group: s.group, color: s.color, lat: s.lat, lon: s.lon,
    height_m: (main && num(tx.height_m)) || num(s.height_m) || 10, freq_mhz: f,
    power_w: r ? r.power_w : num(tx.power_w, 50), gain_dbi: r ? r.gain_dbi : num(tx.gain_dbi, 0), loss_db: r ? r.loss_db : num(tx.loss_db, 0) };
  if (r && num(r.bw)) { e.bw = r.bw; e.fb = r.fb; e.az = main ? num(tx.az, 0) : 0; }
  if (r?.kind === "repeater") {
    const off = (num(r.input_mhz) ?? repeaterPlan(r.freq_mhz)?.input ?? r.freq_mhz) - r.freq_mhz;
    e.duplex = true; e.input_mhz = +(f + off).toFixed(4); e.duplexer_db = num(r.duplexer_db, 0);
    const rs = main && tx.rx_site_id && tx.rx_site_id !== s.id && sites.find((x) => x.id === tx.rx_site_id);
    if (rs) e.rx_site = { name: rs.name, lat: rs.lat, lon: rs.lon, height_m: rs.height_m, gain_dbi: r.gain_dbi, loss_db: r.loss_db, az: e.az, bw: e.bw, fb: e.fb };
  }
  return e;
}
function repeaterText(e) {
  if (!e.duplex) return "";
  const o = offsetLabel(e.input_mhz - e.freq_mhz);
  return `repeater ${o}` + (e.rx_site ? ` · RX at ${e.rx_site.name}` : e.duplexer_db ? ` · duplexer ${e.duplexer_db} dB` : "");
}
const fmtMHz = (f) => (f == null || f === "" ? null : `${mhz4(f)} MHz`);
const eirpText = (p, g, l) => {
  if (!p) return "";
  const eirp = 10 * Math.log10(p * 1000) + (g || 0) - (l || 0);
  return `EIRP ${eirp.toFixed(1)} dBm = ${(10 ** (eirp / 10) / 1000).toFixed(1)} W  ·  ERP ${(10 ** ((eirp - 2.15) / 10) / 1000).toFixed(1)} W`;
};

async function loadAll(fit = false) {
  [sites, radios] = await Promise.all([api("GET", "/api/sites"), api("GET", "/api/radios")]);
  studyIds = studyIds.filter((id) => sites.some((s) => s.id === id));
  renderSites(); renderRadios(); renderStudySite(); txRender();
  if ($("#tab-links").classList.contains("on")) linkSets();
  if (fit && sites.length) map.fitBounds(L.latLngBounds(sites.map((s) => [s.lat, s.lon])).pad(0.6), { maxZoom: 11 });
}

function siteMeta(s) {
  return [`antennas at ${fmtLen(s.height_m)}`, maidenhead(s.lat, s.lon), s.notes].filter(Boolean).join(" · ");
}

function renderSites() {
  const el = $("#site-list");
  if (!sites.length) { el.innerHTML = `<div class="empty">No locations yet.<br>Double-click the map (or use <b>＋ Pin</b>), or import a CSV.</div>`; }
  else {
    const groups = {};
    const az = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    [...sites].sort((a, b) => az(a.name, b.name)).forEach((s) => (groups[s.group || "Ungrouped"] ||= []).push(s));
    el.innerHTML = Object.entries(groups).sort(([a], [b]) => (a === "Ungrouped") - (b === "Ungrouped") || az(a, b)).map(([g, list]) => `
      <div class="group-h">${esc(g)}</div>
      ${list.map((s) => `
        <div class="site${isTx(s) ? " sel" : ""}" data-id="${esc(s.id)}">
          <span class="dot" style="background:${esc(s.color || "#e6194b")}"></span>
          <div class="grow"><div class="nm">${esc(s.name)}${isTx(s) ? ` <span class="badge tx">study site</span>` : ""}</div><div class="meta">${esc(siteMeta(s))}</div></div>
        </div>`).join("")}`).join("");
  }
  $("#group-names").innerHTML = [...new Set(sites.map((s) => s.group).filter(Boolean))].map((g) => `<option value="${esc(g)}">`).join("");
  el.querySelectorAll(".site").forEach((row) => {
    row.onclick = (e) => {
      const s = sites.find((x) => x.id === row.dataset.id);
      if (e.ctrlKey || e.metaKey || e.shiftKey) setStudy(isTx(s) ? studyIds.filter((id) => id !== s.id) : [...studyIds, s.id]);
      else setStudy([s.id]);
      map.panTo([s.lat, s.lon]);
    };
    row.ondblclick = () => openEditor(sites.find((x) => x.id === row.dataset.id));
  });
  drawMarkers();
}

function renderStudySite() {
  const el = $("#study-site"); if (!el) return;
  const az = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const sorted = [...sites].sort(az);
  const opts = (sel, skip) => `<option value="">— pick a location —</option>` +
    sorted.filter((s) => s.id === sel || !skip.includes(s.id)).map((s) => `<option value="${esc(s.id)}" ${s.id === sel ? "selected" : ""}>${esc(s.name)}</option>`).join("");
  const [first, ...more] = studyIds;
  const s0 = sites.find((s) => s.id === first);
  el.innerHTML = `
    <select id="ss-main">${opts(first, studyIds)}</select>
    ${s0 ? `<div class="meta ss-meta">${esc(siteMeta(s0))}</div>` : `<p class="hint">Pick the transmitter to study, or click it in the Sites list or on the map.</p>`}
    ${more.length ? `<div class="ss-more"><div class="meta">Also in this study (same system):</div>${more.map((id) => {
      const s = sites.find((x) => x.id === id);
      return `<span class="chip">${esc(s?.name ?? "?")}<button class="link" data-rm="${esc(id)}" title="Remove from the study">✕</button></span>`;
    }).join("")}</div>` : ""}
    ${s0 ? `<details class="ss-add"${more.length ? " open" : ""}><summary>Add another site to this study</summary>
      <p class="hint">For a linked repeater system, simulcast, or mesh: the sites are computed together, so Results can show the combined footprint, which site is strongest where, and overlap.</p>
      <select id="ss-add">${opts("", studyIds).replace("— pick a location —", "— add a location —")}</select></details>` : ""}`;
  $("#ss-main").onchange = (e) => setStudy(e.target.value ? [e.target.value, ...more.filter((id) => id !== e.target.value)] : more);
  $("#ss-add")?.addEventListener("change", (e) => e.target.value && setStudy([...studyIds, e.target.value]));
  el.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => setStudy(studyIds.filter((id) => id !== b.dataset.rm))));
}

function txSave() { localStorage.setItem("propmap.tx", JSON.stringify(tx)); }
function txRender() {
  if (!$("#tx-radio")) return;
  const main = sites.find((s) => s.id === studyIds[0]);
  $("#tx-src").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.src === tx.src));
  fillRadioSelect($("#tx-radio"));
  $("#tx-radio").value = tx.radio_id; if ($("#tx-radio").value !== tx.radio_id) $("#tx-radio").value = "";
  $("#tx-radio-l").hidden = tx.src !== "profile";
  $("#tx-custom").hidden = tx.src !== "custom";
  $("#tx-p").value = tx.power_w ?? ""; $("#tx-g").value = tx.gain_dbi ?? ""; $("#tx-l").value = tx.loss_db ?? "";
  setMetric($("#tx-h"), num(tx.height_m)); $("#tx-h").placeholder = main ? `usual: ${fmtLen(main.height_m)}` : "";
  const r = txRadio();
  $("#tx-az-l").hidden = !(r && num(r.bw)); $("#tx-az").value = tx.az ?? 0;
  const rpt = r?.kind === "repeater";
  $("#tx-rx-l").hidden = !rpt;
  if (rpt) {
    $("#tx-rx").innerHTML = `<option value="">Same site (duplexer, ${esc(num(r.duplexer_db, 0))} dB per path)</option>` +
      [...sites].filter((x) => x.id !== main?.id).sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => `<option value="${esc(x.id)}">Split site: receive at ${esc(x.name)} (${esc(fmtLen(x.height_m))})</option>`).join("");
    $("#tx-rx").value = tx.rx_site_id || ""; if ($("#tx-rx").value !== (tx.rx_site_id || "")) $("#tx-rx").value = "";
  }
  const e = main ? effSite(main) : null;
  $("#tx-info").textContent = !e ? "" : (tx.src === "profile" && !r) ? "Pick a template or one of your radios, or switch to Enter details."
    : [r ? `${r.name}: ${r.power_w} W, ${r.gain_dbi ?? 0} dBi, ${r.loss_db ?? 0} dB feedline` : "", e.duplex ? repeaterText(e) : "", eirpText(e.power_w, e.gain_dbi, e.loss_db + (e.duplex && !e.rx_site ? e.duplexer_db : 0))].filter(Boolean).join(" · ");
}
function txFromForm() {
  tx = { ...tx, power_w: num($("#tx-p").value), gain_dbi: num($("#tx-g").value), loss_db: num($("#tx-l").value),
    height_m: inMetric($("#tx-h")), az: num($("#tx-az").value, 0), rx_site_id: $("#tx-rx").value || "" };
  txSave(); txRender(); staleCheck();
}
["#tx-p", "#tx-g", "#tx-l", "#tx-h", "#tx-az"].forEach((id) => $(id).addEventListener("change", txFromForm));
$("#tx-rx").addEventListener("change", txFromForm);
$("#tx-src").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-src]"); if (!b) return;
  tx.src = b.dataset.src; txSave(); txRender(); staleCheck();
});
$("#tx-radio").addEventListener("change", () => {
  tx.radio_id = $("#tx-radio").value; tx.rx_site_id = "";
  const r = txRadio();
  // the radio's frequency becomes the study's (you can still change it under Band / Frequency)
  if (r?.freq_mhz) { $("#m-freq").value = mhz4(r.freq_mhz); mBandSync(); bandInfo(true); envHint(); coordHint(); }
  txSave(); txRender(); staleCheck();
});

function markerIcon(s) {
  const c = esc(s.color || "#e6194b");
  if (isTx(s)) return L.divIcon({ className: "tx-marker", iconSize: [44, 44], iconAnchor: [22, 22],
    html: `<span class="tx-ring" style="border-color:${c}"></span><span class="tx-dot" style="background:${c}"></span>` });
  return L.divIcon({ className: "pin-marker", iconSize: [16, 22], iconAnchor: [8, 21],
    html: `<svg width="16" height="22" viewBox="0 0 22 30"><path d="M11 29C11 29 2 17.5 2 11a9 9 0 0 1 18 0c0 6.5-9 18-9 18z" fill="${c}" stroke="#fff" stroke-width="2"/><circle cx="11" cy="11" r="3.4" fill="#fff"/></svg>` });
}

function drawMarkers() {
  Object.values(markers).forEach((m) => m.remove());
  otherPins.clearLayers();
  markers = {};
  for (const s of sites) {
    const tx = isTx(s);
    const m = L.marker([s.lat, s.lon], { icon: markerIcon(s), draggable: false, title: s.name, zIndexOffset: tx ? 1000 : 0 }).addTo(tx ? map : otherPins);
    m.bindTooltip(s.name, { direction: "top", offset: [0, tx ? -14 : -20], permanent: tx, className: tx ? "tx-label" : "" });
    m.bindPopup(() => {
      const d = document.createElement("div");
      d.innerHTML = `<b>${esc(s.name)}</b>${s.notes ? `<br><i>${esc(s.notes)}</i>` : ""}<br><span class="meta">${esc(siteMeta(s))}</span><br>${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}
        <div class="popup-actions"><button data-a="cov">▶ Run coverage from here</button>${tx ? "" : `<button data-a="add" title="Add to the current study as another site of the same system">＋ Add to this study</button>`}<button data-a="pf">⟋ Path profile from here</button><button data-a="move" title="Unlock this pin so you can drag it to a new spot">✥ Move pin</button><button data-a="edit">✎ Edit location</button></div>`;
      d.querySelector('[data-a="cov"]').onclick = () => { m.closePopup(); setStudy([s.id]); runCoverage(); };
      d.querySelector('[data-a="add"]')?.addEventListener("click", () => { m.closePopup(); setStudy([...studyIds, s.id]); });
      d.querySelector('[data-a="edit"]').onclick = () => { m.closePopup(); openEditor(s); };
      d.querySelector('[data-a="move"]').onclick = () => { m.closePopup(); m.dragging.enable(); status(`Drag ${s.name} to its new spot`, "", 6000); };
      d.querySelector('[data-a="pf"]').onclick = () => { m.closePopup(); setTool("profile"); profileClick({ lat: s.lat, lon: s.lon }, s); };
      return d;
    }, { offset: [0, tx ? -6 : -16] });
    m.on("dblclick", (e) => { L.DomEvent.stop(e); if (tool !== "profile") { m.closePopup(); openEditor(s); } });
    m.on("click", () => { if (tool === "profile") { m.closePopup(); profileClick({ lat: s.lat, lon: s.lon }, s); } });
    // pins are locked: "Move pin" in the popup unlocks one for a single drag, then it locks again
    m.on("dragend", async () => {
      m.dragging.disable();
      const ll = m.getLatLng(); s.lat = +ll.lat.toFixed(6); s.lon = +ll.lng.toFixed(6);
      await api("PUT", "/api/sites", s); renderSites();
      status(`${s.name} moved to ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`, "", 4000);
    });
    markers[s.id] = m;
  }
}

// Templates sorted by band (lowest frequency first) under a heading per band, then handheld →
// mobile → base / node → repeater, then by power.
const TPL_BANDS = [[26.9, 27.5, "CB (11 m)"], [28, 29.7, "10 m"], [50, 54, "6 m"], [144, 148, "2 m"], [151, 155, "MURS"],
  [219, 225, "1.25 m"], [420, 450, "70 cm"], [462, 468, "GMRS / FRS"], [902, 928, "33 cm (900 MHz)"],
  [1240, 1300, "23 cm"], [2300, 2500, "2.4 GHz"], [5650, 5925, "5.8 GHz"]];
const tplBand = (f) => TPL_BANDS.find(([lo, hi]) => f >= lo && f <= hi)?.[2] ?? `${mhz4(f)} MHz`;
const tplRole = (r) => (/handheld/i.test(r.name) ? 0 : /mobile/i.test(r.name) ? 1 : r.kind === "repeater" || /repeater/i.test(r.name) ? 3 : 2);
function templateGroups(tpl) {
  const sorted = [...tpl].sort((a, b) => (+a.freq_mhz - +b.freq_mhz) || (tplRole(a) - tplRole(b)) || (+a.power_w - +b.power_w) || a.name.localeCompare(b.name));
  // order bands by their lowest frequency; keep each band's templates together even if a band spans a gap
  const groups = new Map();
  for (const r of sorted) { const k = tplBand(+r.freq_mhz); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  for (const list of groups.values()) list.sort((a, b) => (tplRole(a) - tplRole(b)) || (+a.power_w - +b.power_w) || (+a.freq_mhz - +b.freq_mhz) || a.name.localeCompare(b.name));
  return [...groups].map(([k, list]) => `<div class="tpl-band">${esc(k)}</div>${list.map(radioRow).join("")}`).join("");
}
function radioRow(r) {
  return `<div class="radio" data-id="${esc(r.id)}"><div class="grow"><div class="nm">${esc(r.name)}</div>
    <div class="meta">${esc(fmtMHz(r.freq_mhz))} · ${esc(r.power_w)} W · ${esc(r.gain_dbi ?? 0)} dBi · ${esc(r.loss_db ?? 0)} dB loss</div></div></div>`;
}
let templatesOpen = null;
function renderRadios() {
  const el = $("#radio-list");
  const mine = radios.filter((r) => !r.template), tpl = radios.filter((r) => r.template);
  if (templatesOpen === null) templatesOpen = !mine.length;
  el.innerHTML = (mine.length ? mine.map(radioRow).join("") : `<div class="empty small-empty">No radios of your own yet. Start from a template below, or use <b>＋ Radio</b>.</div>`) +
    `<details class="templates" ${templatesOpen ? "open" : ""}><summary>Templates (${tpl.length}) <span class="meta">starting points; saving one makes your own copy</span></summary>
      ${templateGroups(tpl)}
      <div class="row gap"><button class="small" id="btn-restore-tpl">Restore missing templates</button></div></details>`;
  el.querySelector("details").addEventListener("toggle", (e) => (templatesOpen = e.target.open));
  el.querySelectorAll(".radio").forEach((row) => (row.onclick = () => openRadioEditor(radios.find((r) => r.id === row.dataset.id))));
  $("#btn-restore-tpl").onclick = async () => {
    const r = await api("POST", "/api/radios/templates/restore");
    await loadAll(); status(r.restored ? `Restored ${r.restored} template(s)` : "All templates are present", "", 3000);
  };
}

// ---------------------------------------------------------------- location editor
// Radio fields locations used to carry, before the equipment moved to the Study tab.
const LEGACY_SITE_FIELDS = ["power_w", "freq_mhz", "gain_dbi", "loss_db", "radio_id", "enabled", "az", "bw", "fb", "radius_km", "rx_site_id"];
const form = $("#site-form");
let editing = null;
function fillRadioSelect(sel) {
  const opt = (r) => `<option value="${esc(r.id)}">${esc(r.name)} — ${esc(fmtMHz(r.freq_mhz))}, ${esc(r.power_w)} W</option>`;
  const mine = radios.filter((r) => !r.template), tpl = radios.filter((r) => r.template);
  sel.innerHTML = `<option value="">— pick a template or radio —</option>` +
    (mine.length ? `<optgroup label="My radios">${mine.map(opt).join("")}</optgroup>` : "") +
    (tpl.length ? `<optgroup label="Templates">${tpl.map(opt).join("")}</optgroup>` : "");
}
// ---- color palette for locations: 15 hues x 4 tones plus a gray column (64 swatches), any other via Custom…
const SWATCHES = (() => {
  const hex = (h, sat, l) => {
    sat /= 100; l /= 100;
    const f = (n) => { const k = (n + h / 30) % 12, a = sat * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  const hues = [0, 15, 30, 45, 60, 85, 120, 150, 175, 195, 210, 230, 260, 285, 320];
  const tones = [[85, 30], [85, 45], [80, 60], [75, 76]];
  const grays = ["#000000", "#555555", "#999999", "#cccccc"];
  return tones.flatMap(([sat, l], r) => [...hues.map((h) => hex(h, sat, l)), grays[r]]);
})();
function colorPickRender() {
  const cur = form.elements.color.value.toLowerCase();
  $("#ed-color-now").style.background = cur; $("#ed-color-hex").textContent = cur;
  $("#ed-swatches").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.c === cur));
  // colors already used by groups, to keep a group consistent
  const gs = {};
  for (const x of sites) if (x.group?.trim() && x.color) { const g = x.group.trim(); (gs[g] ||= {}); gs[g][x.color] = (gs[g][x.color] || 0) + 1; }
  const used = Object.entries(gs).map(([g, n]) => [g, Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]]).sort((a, b) => a[0].localeCompare(b[0]));
  $("#ed-group-swatches").hidden = !used.length;
  $("#ed-group-swatches").innerHTML = used.length ? `<span class="sw-label">Groups</span>` + used.map(([g, c]) =>
    `<button type="button" data-c="${esc(c)}" title="${esc(g)}" style="background:${esc(c)}" class="${c.toLowerCase() === cur ? "on" : ""}"></button>`).join("") : "";
}
$("#ed-swatches").innerHTML = SWATCHES.map((c) => `<button type="button" data-c="${c}" title="${c}" style="background:${c}"></button>`).join("");
for (const id of ["#ed-swatches", "#ed-group-swatches"]) $(id).addEventListener("click", (e) => {
  const b = e.target.closest("button[data-c]"); if (!b) return;
  form.elements.color.value = b.dataset.c; colorPickRender(); edGroupSync();
});

// A group's color: the one most of its locations use (ignoring the location being edited).
function groupColor(group, exceptId) {
  const g = (group || "").trim().toLowerCase(); if (!g) return null;
  const n = {};
  for (const x of sites) if (x.id !== exceptId && (x.group || "").trim().toLowerCase() === g && x.color) n[x.color] = (n[x.color] || 0) + 1;
  const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}
function edGroupSync() {
  const g = form.elements.group.value.trim(), others = sites.filter((x) => x.id !== editing?.id && (x.group || "").trim().toLowerCase() === g.toLowerCase());
  const gc = groupColor(g, editing?.id);
  const differ = others.some((x) => x.color !== form.elements.color.value);
  $("#ed-group-all").hidden = !g || !others.length || !differ;
  $("#ed-group-all").textContent = `Use this color for all ${others.length + 1} in “${g}”`;
  return gc;
}
function openEditor(s) {
  editing = s;
  const isNew = !s.id;
  $("#ed-title").textContent = isNew ? "New location" : `Edit ${s.name}`;
  $("#ed-delete").style.visibility = isNew ? "hidden" : "visible";
  const d = { name: "", group: "", height_m: 30.48, ...s };
  if (!d.color) d.color = groupColor(d.group) || PALETTE[sites.length % PALETTE.length];
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") el.checked = d[el.name] !== false;
    else if (el.dataset.u) setMetric(el, d[el.name]);
    else el.value = d[el.name] ?? "";
  }
  edGroupSync(); colorPickRender();
  $("#editor").hidden = false;
  fetchGround();
  form.elements.name.focus();
}
async function fetchGround() {
  const lat = num(form.elements.lat.value), lon = num(form.elements.lon.value);
  $("#ed-ground").textContent = "…";
  if (lat == null || lon == null) return;
  if (document.activeElement !== $("#ed-grid")) $("#ed-grid").value = maidenhead(lat, lon);
  try { const r = await api("GET", `/api/elevation?lat=${lat}&lon=${lon}`); $("#ed-ground").textContent = `${both(r.elevation_m)} ASL`; }
  catch { $("#ed-ground").textContent = "unavailable"; }
}
form.elements.lat.addEventListener("change", fetchGround);
form.elements.lon.addEventListener("change", fetchGround);
for (const f of ["lat", "lon"]) form.elements[f].addEventListener("input", () => {
  const lat = num(form.elements.lat.value), lon = num(form.elements.lon.value);
  if (lat != null && lon != null) $("#ed-grid").value = maidenhead(lat, lon);
});
$("#ed-grid").addEventListener("input", () => {
  const c = fromMaidenhead($("#ed-grid").value);
  $("#ed-grid").classList.toggle("bad-input", !!$("#ed-grid").value.trim() && !c);
  if (!c) return;
  form.elements.lat.value = c.lat; form.elements.lon.value = c.lon;
});
$("#ed-grid").addEventListener("change", () => { if (fromMaidenhead($("#ed-grid").value)) fetchGround(); });
// Joining a group takes on its color; the color can still be changed afterwards.
form.elements.group.addEventListener("change", () => { const gc = groupColor(form.elements.group.value, editing?.id); if (gc) form.elements.color.value = gc; colorPickRender(); edGroupSync(); });
form.elements.color.addEventListener("input", () => { colorPickRender(); edGroupSync(); });
$("#ed-group-all").onclick = async () => {
  const g = form.elements.group.value.trim().toLowerCase(), col = form.elements.color.value;
  const list = sites.filter((x) => x.id !== editing?.id && (x.group || "").trim().toLowerCase() === g && x.color !== col);
  for (const x of list) await api("PUT", "/api/sites", { ...x, color: col });
  await loadAll(); edGroupSync(); status(`Recolored ${list.length} location(s) in “${form.elements.group.value.trim()}”`, "", 2500);
};
$("#ed-cancel").onclick = () => ($("#editor").hidden = true);
$("#editor").addEventListener("mousedown", (e) => { if (e.target.id === "editor") $("#editor").hidden = true; });
$("#ed-delete").onclick = async () => {
  if (!editing?.id) return;
  await api("DELETE", `/api/sites/${encodeURIComponent(editing.id)}`);
  $("#editor").hidden = true; await loadAll();
};
form.onsubmit = async (e) => {
  e.preventDefault();
  const doc = { ...editing };
  for (const k of LEGACY_SITE_FIELDS) delete doc[k];
  for (const el of form.elements) {
    if (!el.name) continue;
    doc[el.name] = el.type === "checkbox" ? el.checked : el.dataset.u ? inMetric(el) : el.type === "number" ? num(el.value) : el.value.trim();
  }
  try {
    const saved = await api("PUT", "/api/sites", doc); $("#editor").hidden = true; await loadAll();
    if (!studyIds.length && saved?.id) setStudy([saved.id]);   // the first pin becomes the study site
  }
  catch (err) { status(err.message, "err", 5000); }
};

// ---------------------------------------------------------------- radio profile editor
const rform = $("#radio-form");
let editingRadio = null;
const rdBandSync = bindBandPicker($("#rd-band"), rform.elements.freq_mhz);
function openRadioEditor(r) {
  editingRadio = r || {};
  const tpl = !!r?.template;
  $("#rd-title").textContent = tpl ? `Template: ${r.name}` : r ? `Edit ${r.name}` : "New radio profile";
  $("#rd-tpl-note").hidden = !tpl;
  $("#rd-save").textContent = tpl ? "Save as my radio" : "Save";
  $("#rd-delete").textContent = tpl ? "Remove template" : "Delete";
  $("#rd-delete").style.visibility = r ? "visible" : "hidden";
  const d = { name: "", kind: "station", antenna: "custom", freq_mhz: num($("#m-freq").value, 146.52), power_w: 50, gain_dbi: 0, loss_db: 0, duplexer: "cavity", ...editingRadio };
  rform.elements.antenna.innerHTML = Object.entries(ANTENNAS).map(([k, a]) => `<option value="${k}">${esc(a.label)}${a.gain != null ? ` · ${a.gain} dBi` : ""}${a.bw ? `, ${a.bw}° beam` : ""}</option>`).join("");
  rform.elements.duplexer.innerHTML = Object.entries(DUPLEXERS).map(([k, x]) => `<option value="${k}">${esc(x.label)}</option>`).join("");
  for (const el of rform.elements) if (el.name) el.value = d[el.name] ?? "";
  fmtMHzInputs(rform);
  if (!rform.elements.antenna.value) rform.elements.antenna.value = "custom";
  if (!rform.elements.duplexer.value) rform.elements.duplexer.value = "cavity";
  rdBandSync(); radioKindSync(false); radioInfo();
  $("#radio-editor").hidden = false; rform.elements.name.focus();
}
const radioInfo = () => {
  const dup = rform.elements.kind.value === "repeater" ? num(rform.elements.duplexer_db.value, 0) : 0;
  $("#rd-erp").textContent = eirpText(num(rform.elements.power_w.value, 0), num(rform.elements.gain_dbi.value, 0), num(rform.elements.loss_db.value, 0) + dup)
    + (dup ? `  (after ${dup} dB duplexer)` : "");
};
rform.addEventListener("input", radioInfo);
// Repeater fields: input frequency from the band's standard offset, duplexer loss from the band's typical figure.
function radioKindSync(userChange) {
  const f = rform.elements, rpt = f.kind.value === "repeater";
  $("#rd-rpt").hidden = !rpt;
  $("#rd-freq-l").firstChild.textContent = rpt ? "Output / transmit (MHz)" : "Frequency (MHz)";
  const ant = ANTENNAS[f.antenna.value] || ANTENNAS.custom;
  const dir = !!ant.bw || num(f.bw.value) != null;
  document.querySelectorAll(".rd-dir").forEach((x) => (x.hidden = !dir));
  $("#rd-ant-note").textContent = (ant.note || "") + (dir ? " Point it with each location's azimuth." : "");
  if (!rpt) { $("#rd-rpt-note").textContent = ""; return; }
  const plan = repeaterPlan(f.freq_mhz.value);
  if (plan && (userChange || num(f.input_mhz.value) == null)) f.input_mhz.value = mhz4(plan.input);
  const dx = DUPLEXERS[f.duplexer.value];
  if (dx?.db && (userChange || num(f.duplexer_db.value) == null)) f.duplexer_db.value = dx.db(plan);
  f.duplexer_db.readOnly = !!dx?.db;
  const off = num(f.input_mhz.value) != null ? +(num(f.input_mhz.value) - num(f.freq_mhz.value, 0)).toFixed(4) : null;
  const alts = plan?.alts || [];
  $("#rd-offset").innerHTML = alts.map((a) => `<option value="${a}">${offsetLabel(a)}${a === plan.offset ? " (standard)" : ""}</option>`).join("") +
    (off != null && !alts.includes(off) ? `<option value="${off}">${offsetLabel(off)} (custom)</option>` : "") +
    `<option value="custom">Custom: type the input frequency</option>`;
  $("#rd-offset").value = off != null ? String(off) : "custom";
  $("#rd-rpt-note").textContent = plan ? `${plan.band}: ${plan.note} Typical cavity duplexer ≈ ${plan.cavity} dB per path; use your unit's spec sheet if you have it.`
    : "No standard repeater sub-band at this frequency: enter the input frequency.";
}
rform.elements.kind.addEventListener("change", () => radioKindSync(true));
rform.elements.duplexer.addEventListener("change", () => { radioKindSync(true); radioInfo(); });
rform.elements.freq_mhz.addEventListener("change", () => { radioKindSync(true); radioInfo(); });
$("#rd-band").addEventListener("change", () => { radioKindSync(true); radioInfo(); });
rform.elements.input_mhz.addEventListener("input", () => radioKindSync(false));
$("#rd-offset").addEventListener("change", () => {
  const v = $("#rd-offset").value;
  if (v === "custom") { rform.elements.input_mhz.focus(); rform.elements.input_mhz.select(); return; }
  rform.elements.input_mhz.value = mhz4(num(rform.elements.freq_mhz.value, 0) + +v);
  radioKindSync(false);
});
rform.elements.antenna.addEventListener("change", () => {
  const a = ANTENNAS[rform.elements.antenna.value];
  if (a?.gain != null) rform.elements.gain_dbi.value = a.gain;
  if (a) { rform.elements.bw.value = a.bw ?? ""; rform.elements.fb.value = a.fb ?? ""; }
  radioKindSync(false); radioInfo();
});
rform.elements.gain_dbi.addEventListener("input", () => {
  const a = ANTENNAS[rform.elements.antenna.value];
  if (a?.gain != null && num(rform.elements.gain_dbi.value) !== a.gain) rform.elements.antenna.value = "custom";
});
$("#btn-add-radio").onclick = () => openRadioEditor(null);
$("#rd-cancel").onclick = () => ($("#radio-editor").hidden = true);
$("#radio-editor").addEventListener("mousedown", (e) => { if (e.target.id === "radio-editor") $("#radio-editor").hidden = true; });
$("#rd-delete").onclick = async () => {
  if (!editingRadio?.id) return;
  await api("DELETE", `/api/radios/${encodeURIComponent(editingRadio.id)}`);
  if (tx.radio_id === editingRadio.id) { tx.radio_id = ""; txSave(); }
  $("#radio-editor").hidden = true; await loadAll();
};
rform.onsubmit = async (e) => {
  e.preventDefault();
  // Saving a template makes the user's own copy; the template itself is left alone.
  const doc = editingRadio.template ? {} : { ...editingRadio };
  for (const el of rform.elements) if (el.name) doc[el.name] = el.type === "number" ? num(el.value) : el.value.trim();
  doc.template = false;
  if (doc.kind !== "repeater") { delete doc.input_mhz; delete doc.duplexer; delete doc.duplexer_db; }
  if (!(doc.freq_mhz >= 20 && doc.freq_mhz <= 20000)) { status("Frequency must be 20 MHz – 20 GHz (Longley-Rice range)", "err", 5000); return; }
  try {
    await api("PUT", "/api/radios", doc); $("#radio-editor").hidden = true; await loadAll();
    if (editingRadio.template) status(`Saved "${doc.name}" to My radios`, "", 3000);
  }
  catch (err) { status(err.message, "err", 5000); }
};

// ---------------------------------------------------------------- import / export
function download(name, text, type) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvCell = (v) => { v = v == null ? "" : String(v); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

$("#btn-export-csv").onclick = () => {
  const lenCol = imp() ? "height_ft" : "height_m";
  const cols = ["name", "group", "lat", "lon", lenCol, "color", "notes", "grid"];
  const r1 = (v, k) => (v == null || v === "" ? "" : +(+v * k).toFixed(2));
  const rows = sites.map((s) => [s.name, s.group, s.lat, s.lon, r1(s.height_m, imp() ? FT : 1), s.color, s.notes, maidenhead(s.lat, s.lon)]);
  download("propmap-locations.csv", [cols, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n", "text/csv");
};
$("#btn-export-json").onclick = () =>
  download("propmap-backup.json", JSON.stringify({ format: "propmap/1", sites, radios: radios.filter((r) => !r.template), settings: readSettings() }, null, 2), "application/json");

function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0];
  const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";   // Radio Mobile uses ;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const COL_ALIASES = {
  name: ["name", "site", "location", "label", "callsign", "call"], group: ["group", "category", "folder"],
  lat: ["lat", "latitude"], lon: ["lon", "lng", "long", "longitude"], grid: ["grid", "grid_square", "gridsquare", "locator", "maidenhead", "qth_locator"],
  height_ft: ["height_ft", "antenna_height_ft", "agl_ft", "height_agl_ft"], height_m: ["height_m", "antenna_height_m", "agl_m", "height_agl_m"],
  height: ["height", "antenna_height", "agl"],
  transmit: ["transmit", "tx", "enabled", "active"], radio: ["radio", "radio_profile", "profile"],
  power_w: ["power_w", "power", "watts", "tx_power", "tx_power_w"], freq_mhz: ["freq_mhz", "freq", "frequency", "mhz", "frequency_mhz"],
  gain_dbi: ["gain_dbi", "gain", "antenna_gain", "antenna_gain_dbi"], loss_db: ["loss_db", "loss", "feedline_loss", "cable_loss", "feedline_loss_db"],
  az: ["azimuth", "az", "bearing"], bw: ["beamwidth", "bw", "beam_width"], fb: ["front_back_db", "fb", "front_back", "f_b"],
  radius_mi: ["radius_mi"], radius_km: ["radius_km"], color: ["color", "colour"], notes: ["notes", "note", "comment", "description"],
};
const normKey = (k) => k.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

// Radio Mobile "unit list": no header; name;lat;lon;antenna height m;ground m;;;grid;UTM;map ref
function fromRadioMobile(rows) {
  const isNum = (v) => v != null && v.trim() !== "" && !isNaN(+v);
  if (!rows.length || !rows.every((r) => r.length >= 3 && isNum(r[1]) && isNum(r[2]))) return null;
  return [["name", "lat", "lon", "height_m"], ...rows.map((r) => [r[0], r[1], r[2], isNum(r[3]) ? r[3] : ""])];
}

async function importCSV(text) {
  let rows = parseCSV(text);
  rows = fromRadioMobile(rows) || rows;
  if (rows.length < 2) throw new Error("no data rows");
  const head = rows[0].map(normKey), idx = {};
  for (const [field, names] of Object.entries(COL_ALIASES)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) idx[field] = i; }
  if (idx.name == null || ((idx.lat == null || idx.lon == null) && idx.grid == null)) throw new Error("CSV needs name plus lat and lon (or a grid square) columns");
  let added = 0, updated = 0; const skipped = [], importGroupColors = {};
  for (let n = 1; n < rows.length; n++) {
    const r = rows[n], get = (f) => (idx[f] == null ? "" : (r[idx[f]] ?? "").trim()), g = (f) => num(get(f));
    const name = get("name"), gc = fromMaidenhead(get("grid"));
    const lat = g("lat") ?? gc?.lat, lon = g("lon") ?? gc?.lon;
    if (!name || lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { skipped.push(n + 1); continue; }
    const old = sites.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const doc = { ...(old || {}), name, lat, lon };
    for (const k of LEGACY_SITE_FIELDS) delete doc[k];   // locations are places; radio columns are ignored
    if (idx.group != null) doc.group = get("group");
    const h = g("height_ft") != null ? g("height_ft") / FT : g("height_m") != null ? g("height_m") : g("height") != null ? (imp() ? g("height") / FT : g("height")) : null;
    if (h != null) doc.height_m = +h.toFixed(2); else if (doc.height_m == null) doc.height_m = 10;
    for (const f of ["color", "notes"]) if (idx[f] != null && get(f)) doc[f] = get(f);
    if (!doc.color) {   // no color given: the group's (from earlier rows or existing locations), else the next palette color
      const gk = (doc.group || "").trim().toLowerCase();
      doc.color = (gk && importGroupColors[gk]) || groupColor(doc.group) || PALETTE[(sites.length + added) % PALETTE.length];
    }
    if (doc.group?.trim() && !importGroupColors[doc.group.trim().toLowerCase()]) importGroupColors[doc.group.trim().toLowerCase()] = doc.color;
    await api("PUT", "/api/sites", doc);
    old ? updated++ : added++;
  }
  return `Imported ${added} new, updated ${updated}` + (skipped.length ? `; skipped row(s) ${skipped.slice(0, 8).join(", ")}${skipped.length > 8 ? "…" : ""} (need name, lat, lon)` : "");
}

async function importJSON(text) {
  const j = JSON.parse(text);
  const list = Array.isArray(j) ? j : j.sites || [];
  for (const r of j.radios || []) await api("PUT", "/api/radios", r);
  for (const s of list) { const d = { ...s }; for (const k of LEGACY_SITE_FIELDS) delete d[k]; await api("PUT", "/api/sites", d); }
  if (j.settings) applySettings(j.settings);
  return `Imported ${list.length} location(s)` + (j.radios?.length ? ` and ${j.radios.length} radio profile(s)` : "");
}

$("#file-import").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const text = await f.text();
    const isJson = /\.json$/i.test(f.name) || /^\s*[[{]/.test(text);
    if (!isJson) radios = await api("GET", "/api/radios");
    const msg = isJson ? await importJSON(text) : await importCSV(text);
    await loadAll(true);
    status(msg, "", 6000);
  } catch (err) { await loadAll(); status(`Import failed: ${err.message}`, "err", 6000); }
  e.target.value = "";
};

// ---------------------------------------------------------------- settings
const mBandSync = bindBandPicker($("#m-band"), $("#m-freq"));

// ---- station types (handheld / mobile / base): stored metric, shown in display units
// Two families of "users": voice/packet radios, and data (AREDN / microwave / Wi-Fi) stations.
const USER_SETS = {
  voice: {
    classes: {
      // handheld gain blank = TSB-88 Table D 4 for the band (head level, body loss included);
      // mobile = quarter-wave at roof center, Table D 3 (-1 dBd)
      handheld: { name: "Handheld", power_w: 5, gain_dbi: null, portable: true, height_m: 1.524 },
      indoor: { name: "Handheld indoors", power_w: 5, gain_dbi: null, portable: true, height_m: 1.524, indoor: true },
      mobile: { name: "Mobile", power_w: 50, gain_dbi: 1.15, height_m: 1.524 },
      base: { name: "Base", power_w: 50, gain_dbi: 4, height_m: 9.144, fixed: true },
    },
    modes: [
      { key: "fm", name: "FM voice", tech: "fm25", ref_dbm: -119, direction: "two-way", note: "TSB-88 Table A-1: the faded signal needed for the chosen voice quality (DAQ), from the radio's 12 dB SINAD sensitivity." },
      { key: "digital", name: "Digital voice", tech: "dmr", ref_dbm: -119, direction: "two-way", note: "TSB-88 Table A-1 figures for DMR, P25 or NXDN, from the radio's 5% BER sensitivity. D-STAR, YSF and M17 aren't in TSB-88: DMR is the closest stand-in." },
      { key: "aprs", name: "APRS 1200", required_dbm: -110, direction: "two-way", note: "Your beacon must reach a digipeater or igate, and its packets must reach you; needs clean audio." },
      { key: "pkt1200", name: "Packet 1200", required_dbm: -110, direction: "two-way", note: "Connected mode (BBS, Winlink): both ends must decode; retries slow it near the edge." },
      { key: "pkt9600", name: "Packet 9600", required_dbm: -104, direction: "two-way", note: "About 6 dB more than 1200 baud, and a flat audio path (data port)." },
    ],
  },
  data: {
    classes: {
      dish: { name: "Dish", power_w: 0.4, gain_dbi: 25, height_m: 9.144 },
      panel: { name: "Panel", power_w: 0.4, gain_dbi: 16, height_m: 6.096 },
      omni: { name: "Omni", power_w: 0.4, gain_dbi: 12, height_m: 9.144 },
      wifi: { name: "Wi-Fi device", power_w: 0.1, gain_dbi: 0, height_m: 1.524 },
    },
    modes: [
      { key: "mcs0", name: "MCS0 · BPSK (link up)", required_dbm: -92, direction: "two-way", note: "Lowest rate, about 3 Mbps per stream at 10 MHz: the link stays up but is slow." },
      { key: "mcs2", name: "MCS2 · QPSK", required_dbm: -88, direction: "two-way", note: "About 10 Mbps per stream at 10 MHz: fine for voice/video calls and messaging." },
      { key: "mcs4", name: "MCS4 · 16-QAM", required_dbm: -82, direction: "two-way", note: "About 20 Mbps per stream at 10 MHz: comfortable for cameras and file transfer." },
      { key: "mcs7", name: "MCS7 · 64-QAM (full rate)", required_dbm: -74, direction: "two-way", note: "About 33 Mbps per stream at 10 MHz: full speed; needs a strong, clean path." },
    ],
  },
};
let family = "voice";
let CLASS_DEFAULTS = USER_SETS.voice.classes;
const userState = { voice: null, data: null };
function buildUserTables() {
  $("#stations-body").innerHTML = Object.entries(CLASS_DEFAULTS).map(([k, d]) => `<tr data-k="${k}"><th>${esc(d.name)}</th>
    <td><input data-f="power_w" type="number" step="any"></td><td><input data-f="gain_dbi" type="number" step="any"${d.portable ? ` placeholder="TSB-88" title="Blank = TSB-88 Table D 4 handheld antenna at head level, body loss included: −7.9 dBi on 2 m and 1.25 m, −3.9 dBi on 70 cm, −2.9 dBi on 33 cm and 23 cm, −12.9 dBi on 10 m and 6 m"` : ""}></td>
    <td><input data-f="height_m" data-u="len" type="number" step="any"></td>
    <td><input data-f="fixed" type="checkbox"></td></tr>`).join("");
  const dirSel = `<select data-f="direction" title="Which way it must work"><option value="two-way">Both ways</option><option value="up">You → site</option><option value="down">Site → you</option></select>`;
  $("#modes-body").innerHTML = MODE_DEFAULTS.map((m) => `<div class="mode-card" data-m="${m.key}" title="${esc(m.note)}">
    <div class="mc-head"><b>${esc(m.name)}</b>${dirSel}</div>
    ${m.tech ? `<div class="mc-body">
      <label class="mc-tech">Technology<select data-f="tech">${Object.entries(LMR_TECH).filter(([k]) => (m.tech.startsWith("fm") ? k.startsWith("fm") : !k.startsWith("fm"))).map(([k, t]) => `<option value="${k}">${esc(t.name)}</option>`).join("")}</select></label>
      <label title="Your radio's reference sensitivity: 12 dB SINAD (analog) or 5% BER (digital). 0.25 µV = −119 dBm.">Radio sensitivity (dBm)<input data-f="ref_dbm" type="number" step="any"></label>
      <label title="TSB-88 faded performance threshold: the median signal needed for the voice quality below">Needs<output data-f="need"></output></label>
    </div>` : `<div class="mc-body"><label>Needs (dBm)<input data-f="required_dbm" type="number" step="any"></label><span class="meta">typical receive level (TSB-88 has no data figure)</span></div>`}
  </div>`).join("");
}
// Switch the Users tables between voice and data, keeping each family's edits.
function setFamily(f, save = true) {
  if (f === family && $("#stations-body").children.length) return;
  if (save && $("#stations-body").children.length) userState[family] = { classes: readClasses(), modes: readModes() };
  family = f; CLASS_DEFAULTS = USER_SETS[f].classes; MODE_DEFAULTS = USER_SETS[f].modes;
  buildUserTables();
  applyClasses(userState[f]?.classes); applyModes(userState[f]?.modes);
}
const clsInput = (k, f) => $(`table.stations tr[data-k="${k}"] input[data-f="${f}"]`);
function readClasses() {
  return Object.entries(CLASS_DEFAULTS).map(([key, d]) => ({
    key, name: d.name,
    power_w: num(clsInput(key, "power_w").value, d.power_w),
    gain_dbi: num(clsInput(key, "gain_dbi").value, d.gain_dbi),
    height_m: inMetric(clsInput(key, "height_m")) ?? d.height_m,
    ...(d.indoor ? { indoor: true } : {}),
    ...(d.portable ? { portable: true } : {}),
    fixed: !!clsInput(key, "fixed")?.checked,
  }));
}
function applyClasses(list) {
  for (const [key, d] of Object.entries(CLASS_DEFAULTS)) {
    const c = (list || []).find((x) => x.key === key) || d;
    clsInput(key, "power_w").value = c.power_w ?? d.power_w;
    // the pre-TSB-88 defaults (handheld -2 dBi, mobile 2 dBi) give way to the TSB-88 ones
    const oldDefault = (d.portable && c.gain_dbi === -2) || (key === "mobile" && c.gain_dbi === 2);
    clsInput(key, "gain_dbi").value = (oldDefault ? d.gain_dbi : c.gain_dbi ?? d.gain_dbi) ?? "";
    setMetric(clsInput(key, "height_m"), c.height_m ?? d.height_m);
    if (clsInput(key, "fixed")) clsInput(key, "fixed").checked = c.fixed ?? !!d.fixed;
  }
}
// ---- modes: what each needs and which way it must work
let MODE_DEFAULTS = USER_SETS.voice.modes;
buildUserTables();
const modeInput = (k, f) => $(`#modes-body [data-m="${k}"] [data-f="${f}"]`);
function readModes() {
  return MODE_DEFAULTS.map((d) => {
    const m = { ...d, direction: modeInput(d.key, "direction").value };
    if (d.tech) {
      m.tech = modeInput(d.key, "tech").value || d.tech;
      m.ref_dbm = num(modeInput(d.key, "ref_dbm").value, d.ref_dbm);
      m.required_dbm = fptOf(m.tech, m.ref_dbm);   // faded performance threshold, for display and links
    } else m.required_dbm = num(modeInput(d.key, "required_dbm").value, d.required_dbm);
    return m;
  });
}
function modeNeeds() {
  for (const d of MODE_DEFAULTS) if (d.tech) {
    const m = readModes().find((x) => x.key === d.key);
    modeInput(d.key, "need").textContent = `${m.required_dbm} dBm`;
  }
}
function applyModes(list) {
  for (const d of MODE_DEFAULTS) {
    const m = (list || []).find((x) => x.key === d.key) || d;
    if (d.tech) {   // settings saved before TSB-88 (no tech) take the new defaults
      modeInput(d.key, "tech").value = m.tech || d.tech;
      modeInput(d.key, "ref_dbm").value = m.ref_dbm ?? d.ref_dbm;
    } else modeInput(d.key, "required_dbm").value = m.required_dbm ?? d.required_dbm;
    modeInput(d.key, "direction").value = m.direction || d.direction;
  }
  modeNeeds();
}

$("#q-daq").addEventListener("change", modeNeeds);
$("#modes-body").addEventListener("input", modeNeeds);
$("#modes-body").addEventListener("change", modeNeeds);

// Band tip + legal power cap for the network frequency. Moving to a capped band
// caps the station powers; moving off it restores any power the cap had set.
let lastCap = null;
function bandInfo(userChange) {
  const i = bandFor(num($("#m-freq").value, NaN));
  const b = i >= 0 ? BANDS[i] : null;
  let tip = b?.tip || "";
  if (b?.max) tip += ` Station powers are capped at ${b.max} W on this band.`;
  if (userChange) {
    for (const [key, d] of family === "voice" ? Object.entries(CLASS_DEFAULTS) : []) {
      const el = clsInput(key, "power_w");
      const cur = num(el.value, d.power_w), cap = b?.max ?? Infinity;
      // Untouched (still what the previous band set): take this band's default; edited: only cap it.
      el.value = cur === Math.min(d.power_w, lastCap ?? Infinity) ? Math.min(d.power_w, cap) : Math.min(cur, cap);
    }
  }
  lastCap = b?.max || null;
  $("#band-tip").textContent = tip.trim();
}
$("#m-freq").addEventListener("change", () => bandInfo(true));
function readSettings() {
  const [eps, sig] = $("#m-ground").value.split(",").map(Number);
  return {
    model: { freq_mhz: num($("#m-freq").value, 146), climate: +$("#m-climate").value, n0: num($("#m-n0").value, 301), pol: +$("#m-pol").value,
      epsilon: eps, sigma: sig, mdvar: +$("#m-mdvar").value, time: num($("#m-time").value, 50), location: num($("#m-loc").value, 50),
      situation: num($("#m-sit").value, 50), clutter: $("#m-clutter").value, noise: $("#m-noise").value, study_type: $("#s-type").value,
      coord_service_dbu: num($("#c-svc").value), coord_interference_dbu: num($("#c-int").value), coord_height_m: inMetric($("#c-h")) ?? 9.144,
      daq: +$("#q-daq").value, rel_target: +$("#q-target").value, loc_sigma_db: +$("#q-sigma").value },
    rx: { height_m: inMetric($("#r-height")) ?? 1.524, gain_dbi: num($("#r-gain").value, 0), loss_db: num($("#r-loss").value, 0),
      threshold_dbm: num($("#r-thr").value, -110) },
    radius_km: inMetric($("#s-radius")) ?? 40.234,
    auto_radius: autoRadius,
    tx: { ...tx },   // compared for "settings changed"; kept in this browser, not in saved defaults
    resolution_m: num($("#s-res").value),
    ground: $("#m-ground").value,
    classes: readClasses(),
    modes: readModes(),
    users: { ...userState, [family]: { classes: readClasses(), modes: readModes() } },
  };
}
function applySettings(s) {
  if (!s || !s.model) return;
  const m = s.model, r = s.rx || {};
  $("#m-freq").value = mhz4(m.freq_mhz); $("#m-climate").value = m.climate; $("#m-n0").value = m.n0; $("#m-pol").value = m.pol;
  $("#m-mdvar").value = m.mdvar; $("#m-time").value = m.time; $("#m-loc").value = m.location; $("#m-sit").value = m.situation;
  if (m.clutter) $("#m-clutter").value = m.clutter;
  if (m.noise) $("#m-noise").value = m.noise;
  if (m.study_type) $("#s-type").value = m.study_type;
  // blank = the band's default; 39 / 19 were the old fixed defaults, so treat a saved 39 / 19 as blank
  const oldDefaults = m.coord_service_dbu === 39 && m.coord_interference_dbu === 19;
  $("#c-svc").value = oldDefaults ? "" : m.coord_service_dbu ?? "";
  $("#c-int").value = oldDefaults ? "" : m.coord_interference_dbu ?? "";
  setMetric($("#c-h"), m.coord_height_m ?? 9.144);
  $("#q-daq").value = String(m.daq ?? 3); $("#q-target").value = String(m.rel_target ?? 0.9); $("#q-sigma").value = String(m.loc_sigma_db ?? 8);
  modeNeeds();
  envHint(); coordHint();
  if (s.ground) $("#m-ground").value = s.ground;
  setMetric($("#r-height"), r.height_m ?? 1.524); $("#r-gain").value = r.gain_dbi ?? 0; $("#r-loss").value = r.loss_db ?? 0; $("#r-thr").value = r.threshold_dbm ?? -110;
  setMetric($("#s-radius"), s.radius_km ?? 40.234); $("#s-res").value = s.resolution_m ?? ""; resPicks();
  autoRadius = s.auto_radius ?? true; radiusPicks();
  mBandSync();
  if (s.users) Object.assign(userState, s.users);
  else if (s.classes || s.modes) userState.voice = { classes: s.classes, modes: s.modes };
  setFamily(($("#s-type").value === "data") ? "data" : "voice", false);
  applyClasses(userState[family]?.classes); applyModes(userState[family]?.modes);
  bandInfo(false);
  thrHint();
}
function thrHint() {
  const d = num($("#r-thr").value, -110);
  const uv = Math.sqrt(10 ** (d / 10) / 1000 * 50) * 1e6;
  $("#thr-hint").textContent = `${d} dBm = ${uv < 1 ? uv.toFixed(2) : uv.toFixed(1)} µV across 50 Ω (IARU S-meter: S9 = −93 dBm, 6 dB per S-unit; most FM radios' meters read differently)`;
}
$("#r-thr").addEventListener("input", thrHint);
let studySettings = null;
// Studies live in the server's memory: a restart or update drops them. The rings and results are
// still in the page, but the map image and hover readout are gone, so say so and offer the re-run.
function studyGone() {
  if (!study || study.gone) return;
  study.gone = true;
  overlay?.remove(); overlay = null;
  $("#legend").innerHTML = "";
  $("#btn-run").classList.add("stale");
  $("#btn-run").title = "The server no longer has this study: run it again";
  $("#stale-note").textContent = "The server was restarted, so this study's map is gone. Run it again.";
  status("This study is no longer on the server (PropMap was restarted or updated; studies are kept in memory). Click ▶ Run coverage to redo it.", "err", 0);
}
function staleCheck() {
  if (study?.gone) return;
  const stale = study && studySettings && JSON.stringify(readSettings()) !== studySettings;
  $("#stale-note").textContent = stale ? "Settings changed since the last study" : "";
  $("#btn-run2").textContent = study ? "▶ Re-run coverage" : "▶ Run coverage";
  $("#btn-run").classList.toggle("stale", !!stale);
  $("#btn-run").title = stale ? "Settings changed since the last study: run it again" : "";
}
for (const t of ["#tab-study", "#tab-settings"]) { $(t).addEventListener("change", staleCheck); $(t).addEventListener("input", staleCheck); }
document.querySelectorAll("[data-goto]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); showTab(a.dataset.goto); }));
$("#btn-run2").onclick = () => runCoverage();
// Band default contours: FCC land-mobile values (37/19 dBu at 150 MHz, 38 at 220, 39/21 at 450,
// 40/22 at 800-900) follow 37 + 4.2 log10(f/155) with interference 18 dB below; same rule fills in
// 10 m, 6 m and 23 cm. Mirrors environment.coord_levels on the server.
const coordDefaults = (f) => { const s = Math.round(37 + 4.2 * Math.log10(Math.max(f, 20) / 155)); return [s, s - 18]; };
function coordHint() {
  const f = num($("#m-freq").value, 146.52), k = (dbu) => (dbu - 20 * Math.log10(f) - 77.2).toFixed(1);
  const [ds, di] = coordDefaults(f);
  $("#c-svc").placeholder = `band default ${ds}`; $("#c-int").placeholder = `band default ${di}`;
  const svc = num($("#c-svc").value, ds), itf = num($("#c-int").value, di);
  const basis = f >= 144 && f <= 148 ? "FCC land-mobile VHF values" : f >= 420 && f <= 450 ? "FCC land-mobile UHF values"
    : f >= 222 && f <= 225 ? "the FCC 220 MHz service level" : f >= 902 && f <= 928 ? "FCC 800/900 MHz values" : "the trend of the FCC land-mobile values (no published value for this band)";
  $("#c-hint").textContent = `Band default at ${mhz4(f)} MHz: ${ds} / ${di} dBµV/m, from ${basis}. Using ${svc} dBµV/m ≈ ${k(svc)} dBm (service, 50% of the time) and ${itf} dBµV/m ≈ ${k(itf)} dBm (interference, 10% of the time) into a 0 dBi antenna. ` +
    "Contours use the repeater's ERP after duplexer and feedline losses, terrain only (no trees or buildings), 50% of locations. Leave blank to follow the band. Show them in Results → Coordination contours.";
}
["#c-svc", "#c-int", "#m-freq"].forEach((id) => $(id).addEventListener("input", coordHint));
$("#btn-save-settings").onclick = async () => { await api("PUT", "/api/settings", readSettings()); status("Defaults saved", "", 2000); };

// ---------------------------------------------------------------- tabs
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
function showTab(t) {
  if (t === "links") linkSets();
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x.dataset.tab === t));
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x.id === `tab-${t}`));
}

// ---------------------------------------------------------------- coverage
$("#btn-run").onclick = () => runCoverage();
let studySites = [];       // the sites the shown study was computed for (for rings)
function clearStudy() {
  study = null;
  overlay?.remove(); overlay = null;
  dropRingLines();
  setOtherPins(true, false);
  for (const id of ["#legend", "#summary", "#verdict", "#matrix", "#by-dist", "#coord-sum", "#edge-note", "#ring-caption"]) { const e = $(id); if (e) e.innerHTML = ""; }
  $("#btn-kmz").disabled = true; $("#btn-report").disabled = true; $("#btn-save-study").disabled = true;
  viewCtl.cov.classList.add("leaflet-disabled");
}
async function runCoverage() {
  const on = sites.filter(isTx).map(effSite);
  if (!on.length) { showTab("study"); status("Pick a study site first", "err", 3000); return; }
  const st = readSettings();
  // The current study stays on the map (coverage, outlines, pins, layer menu) while the new one
  // computes; it is swapped out only when the new study arrives, and kept if the run fails.
  $("#btn-run").disabled = true;
  busy(st.auto_radius ? "Finding where coverage ends, then computing the study…" : `Computing coverage for ${on.length} site${on.length > 1 ? "s" : ""}…`,
    `cov:${st.model.study_type}:${st.auto_radius ? "auto" : Math.round(st.radius_km)}:${st.resolution_m ?? "auto"}:${on.length}`, studyEstimate(on.length));
  try {
    const t = st.model.study_type;
    const classes = t === "signal" ? [] : st.classes;
    const modes = t === "signal" ? [] : t === "data" ? st.modes : st.modes.filter((m) => STUDY_MODES[t].includes(m.key));
    const next = await api("POST", "/api/coverage", { sites: on, model: st.model, rx: st.rx, radius_km: st.radius_km, auto_radius: st.auto_radius, units, resolution_m: st.resolution_m, classes, modes });
    busyDone();
    showStudy(next, on, st);
    if (study.auto_radius) setMetric($("#s-radius"), study.radius_km);
    radiusPicks(); resPicks();
    status(`Done in ${study.elapsed_s} s · ${study.auto_radius ? `radius ${fmtDist(study.radius_km, 0)} (auto) · ` : ""}${study.width}×${study.height} cells @ ${fmtLen(study.resolution_m)}`, "", 5000);
    if (st.resolution_m && study.resolution_m > st.resolution_m * 1.15)
      status(`Cells came out at ${fmtLen(study.resolution_m)}, not ${fmtLen(st.resolution_m)}: at ${fmtDist(study.radius_km, 0)} that is this server's limit (${maxCells.toLocaleString()} cells a study). For finer cells use a radius of ${fmtDist(radiusForRes(st.resolution_m), 1)} or less.`, "err", 12000);
    api("GET", "/api/version").then((v) => { secPerMcell = v.sec_per_mcell || secPerMcell; resNote(); }).catch(() => {});
    studySettings = JSON.stringify(readSettings()); staleCheck();
  } catch (err) { status(err.message, "err", 6000); }
  finally { $("#btn-run").disabled = false; }
}
// Put a study on the map and in the Results tab (a fresh run, or a saved study opened again).
function showStudy(next, on, st) {
  if (!next.matrix?.length) { dropRingLines(); for (const id of ["#summary", "#verdict", "#matrix", "#by-dist", "#coord-sum", "#edge-note"]) { const e = $(id); if (e) e.innerHTML = ""; } }
  study = next; studySites = on;
  const keep = $("#d-mode").value;
  fillModeSelect();
  $("#d-mode").value = keep;
  if ($("#d-mode").value !== keep || !$("#d-mode").value || $("#d-mode").selectedOptions[0]?.disabled) $("#d-mode").value = "signal";
  showOverlay(); showTab("display"); otherPinsForStudy();
  map.fitBounds(study.bounds, { padding: [20, 20] });
  viewCtl.cov.classList.remove("leaflet-disabled");
  $("#btn-kmz").disabled = false; $("#btn-report").disabled = false; $("#btn-save-study").disabled = false;
  rememberStudy(on, st);
}

// Legend entries turned off (by position). They belong to one view: changing the view, the
// floor, ceiling or band size starts with every band on again.
let bandsOff = new Set(), bandsView = "";
function displayQuery() {
  const sv = $("#d-step").value;
  const q = new URLSearchParams({ mode: $("#d-mode").value, step_db: sv === "s" ? 6 : num(sv, 6) });
  if (sv === "s") q.set("scale", "s");
  const mn = num($("#d-min").value), mx = num($("#d-max").value);
  if (mn != null) q.set("min_dbm", mn);
  if (mx != null) q.set("max_dbm", mx);
  const view = (study?.id || "") + "?" + q.toString();
  if (view !== bandsView) { bandsView = view; bandsOff = new Set(); }
  if (bandsOff.size) q.set("hide", [...bandsOff].sort((a, b) => a - b).join(","));
  return q.toString();
}
function renderLegend(leg) {
  $("#legend").innerHTML = leg.map((l, i) => `<button type="button" class="lg${l.hidden ? " off" : ""}" data-i="${i}" title="${l.hidden ? "Show" : "Hide"} this band on the map">` +
    `<i style="background:${esc(l.color)}"></i>${esc(l.label)}${l.sub ? `<em>${esc(l.sub)}</em>` : ""}</button>`).join("") +
    (leg.length > 1 ? `<div class="meta lg-hint">Click a band to hide or show it${bandsOff.size ? ` · <a href="#" id="lg-all">show all</a>` : ""}</div>` : "");
  $("#legend").querySelectorAll("button.lg").forEach((b) => (b.onclick = () => {
    const i = +b.dataset.i;
    bandsOff.has(i) ? bandsOff.delete(i) : bandsOff.add(i);
    showOverlay();
  }));
  const all = $("#lg-all"); if (all) all.onclick = (e) => { e.preventDefault(); bandsOff = new Set(); showOverlay(); };
}

async function showOverlay() {
  if (!study) return;
  if (study.gone) return studyGone();
  if ($("#cmp-with").value) return showCompare();
  $("#cmp-hint").textContent = CMP_HINT;
  const q = displayQuery();
  const url = `/api/coverage/${study.id}.png?${q}`;
  if (overlay) overlay.setUrl(url);
  else overlay = L.imageOverlay(url, study.bounds, { opacity: +$("#d-opacity").value, interactive: false, pane: "coverage" }).addTo(map);
  overlay.setBounds(L.latLngBounds(study.bounds));
  try {
    const leg = await api("GET", `/api/coverage/${study.id}/legend?${q}`);
    renderLegend(leg);
  } catch (err) { status(err.message, "err", 5000); }
  const MODE_HINTS = {
    signal: "Signal strength at a receiver with the receiver settings in Settings.",
    best: "With more than one study site: each spot is colored by the site you'd hear strongest there. Useful for seeing which repeater or node covers which area.",
    overlap: "How many sites reach each spot above the receiver threshold. Overlap means redundancy, and possible interference on a shared frequency.",
    coord: "Coordination contours: field strength from the transmitter(s) at the coordination height set in Settings and a 0 dBi antenna. Green = inside the service contour; amber = between the service and interference contours.",
  };
  const v = $("#d-mode").value;
  $("#mode-hint").textContent = v.startsWith("cm:") ? "" : MODE_HINTS[v] || "";
  renderSummary();
}
const RANGE_EDGE = 0.97;   // a range this close to the study radius means "reaches the edge"
const edge = (km) => km >= study.radius_km * RANGE_EDGE;
function rangeText(km, bold = true) {
  if (edge(km)) return `${fmtDist(study.radius_km, 0)}+`;
  return bold ? `<b>${fmtDist(km, 1)}</b>` : fmtDist(km, 1);
}
const cellOf = (ck, mk) => study.matrix.find((x) => x.class === ck && x.mode === mk);
const modeOf = (mk) => study.modes.find((m) => m.key === mk);
const DIR_TEXT = { "two-way": "both ways", up: "you → site", down: "site → you" };

// One plain-English line per station type: best voice mode and how APRS fares.
function renderVerdict() {
  const lines = study.classes.map((c) => {
    const bits = [];
    if (study.modes.length <= 3) {   // the modes picked for this study, one phrase each
      for (const m of study.modes) {
        const x = cellOf(c.key, m.key);
        if (x) bits.push(x.solid_km > 0.3 ? `${esc(m.name)} reliable to ${rangeText(x.solid_km)}, usable to ${rangeText(x.usable_km)}`
          : x.usable_km > 0.3 ? `${esc(m.name)} usable to ${rangeText(x.usable_km)} (not reliable)` : `${esc(m.name)} not usable`);
      }
    } else {   // data rate tiers: fastest and slowest
      const ms = [...study.modes].sort((a, b) => b.required_dbm - a.required_dbm);
      for (const m of [ms[0], ms[ms.length - 1]].filter((v, i, a) => v && a.indexOf(v) === i)) {
        const x = cellOf(c.key, m.key);
        if (x) bits.push(x.usable_km > 0.3 ? `${esc(m.name)} to ${rangeText(x.usable_km)}` : `${esc(m.name)} not reached`);
      }
    }
    return `<div><b>${esc(c.name)}:</b> ${bits.join("; ")}.</div>`;
  });
  $("#verdict").innerHTML = lines.join("");
}

function renderMatrix() {
  const el = $("#matrix");
  if (!study?.matrix?.length) { el.innerHTML = ""; $("#verdict").innerHTML = ""; $("#cell-detail").innerHTML = ""; return; }
  renderVerdict();
  const cur = $("#d-mode").value;
  el.innerHTML = `<table class="matrix"><thead><tr><th></th>${study.classes.map((c) => `<th title="${esc(c.power_w)} W · ${esc(c.gain_dbi)} dBi · ${esc(fmtLen(c.height_m))}">${esc(c.name)}</th>`).join("")}</tr></thead><tbody>
    ${study.modes.map((m) => `<tr><th class="mode" title="${esc(m.note || "")}">${esc(m.name)}</th>${study.classes.map((c) => {
      const x = cellOf(c.key, m.key), v = `cm:${c.key}:${m.key}`;
      const rel = x.solid_km > 0.3, use = x.usable_km > 0.3;
      return `<td data-v="${v}" class="${cur === v ? "on" : ""}" style="background:${rel ? "#d7f5df" : use ? "#fff1c2" : "#fde0e0"}" title="${esc(c.name)} · ${esc(m.name)}: click to map">
        <b>${rel ? rangeText(x.solid_km, false) : "not reliable"}</b><span class="sub">${use ? `usable ${rangeText(x.usable_km, false)}` : "not usable"}</span></td>`;
    }).join("")}</tr>`).join("")}</tbody></table>
    <p class="hint" style="margin:4px 0 0"><b>Reliable</b> (bold): out to here, on average at least ${Math.round((study.criteria?.target ?? 0.9) * 100)}% of places at that distance reach the voice quality (DAQ ${study.criteria?.daq ?? 3}, TIA TSB-88). <b>Usable</b>: at least half do, so expect spotty coverage between the two. Click a cell to map it.</p>`;
  el.querySelectorAll("td[data-v]").forEach((td) => (td.onclick = () => {
    $("#d-mode").value = $("#d-mode").value === td.dataset.v ? "signal" : td.dataset.v;
    showOverlay();
  }));
  renderCellDetail();
  drawRings();
}

// Which station type x mode the rings describe: the selected cell, else the handheld on the study's first mode.
function ringCell() {   // the first ring cell (distance table, edge note)
  const v = $("#d-mode").value;
  if (v.startsWith("cm:")) { const [, ck, mk] = v.split(":"); return cellOf(ck, mk); }
  const c = study.classes[0];
  return (study.modes.length && cellOf(c.key, study.modes[0].key)) || study.matrix[0];
}
// Coverage outlines ("rings"): for each chosen station type x mode, where coverage really reaches the
// reliable target (solid) and 50% (dashed), traced from the study's tile reliabilities. One loud color
// per pair, colors that topographic maps and the coverage ramp never use; each pair toggles on its own.
// No greens, yellows, oranges or browns: those are the topographic map's own colors.
const RING_COLORS = ["#ff1493", "#8f00ff", "#00c3ff", "#e00000", "#1a1aff", "#d500f9", "#111111", "#00e5c0",
  "#ff66cc", "#5c00b8", "#0077ff", "#ff2a55", "#b000b5", "#7a5cff", "#c2185b", "#00a3a3"];
const pairKey = (ck, mk) => `${ck}|${mk}`;
// Each outline line (station type x mode x reliable/usable) is its own map layer, listed in the layer
// menu and in the Results tab; whether it shows is simply whether that layer is on the map.
const KINDS = [["reliable", "Reliable"], ["usable", "Usable"]];
let ringLines = [], ringsQuiet = false;   // quiet: our own layer changes, not clicks in the layer menu   // [{ck, mk, kind, group, color, label, loaded}]
const ringContours = new Map();   // study.id|pair -> outlines from the server
const ringWanted = new Map();     // line key -> on/off, kept across re-runs
function ringPairs() { return study.classes.flatMap((c) => study.modes.map((m) => [c.key, m.key])); }
const ringColor = (ck, mk) => {
  const i = ringPairs().findIndex(([c, m]) => c === ck && m === mk);
  return RING_COLORS[Math.max(0, i) % RING_COLORS.length];
};
const lineKey = (l) => `${l.ck}|${l.mk}|${l.kind}`;
function dropRingLines() {
  ringsQuiet = true;
  for (const l of ringLines) { layersCtl.removeLayer(l.group); l.group.remove(); }
  ringsQuiet = false;
  ringLines = [];
  const el = $("#ring-caption"); if (el) el.innerHTML = "";
}
// The matrix cells with at least one line showing (for the "reaches the edge" note).
function ringCells() {
  const on = new Set(ringLines.filter((l) => map.hasLayer(l.group)).map((l) => pairKey(l.ck, l.mk)));
  return ringPairs().filter(([c, m]) => on.has(pairKey(c, m))).map(([c, m]) => cellOf(c, m)).filter(Boolean);
}
// After a study: one layer per line. The first station type starts on (both lines, every mode),
// unless you'd already set a line on or off.
function drawRings() {
  dropRingLines();
  if (!study?.matrix?.length || study.gone) return;
  const c0 = study.classes[0]?.key;
  ringsQuiet = true;
  for (const [ck, mk] of ringPairs()) {
    const c = study.classes.find((k) => k.key === ck), m = modeOf(mk), color = ringColor(ck, mk);
    for (const [kind, kname] of KINDS) {
      const l = { ck, mk, kind, color, group: L.layerGroup(), loaded: false, label: `${c.name} · ${m.name} · ${kname.toLowerCase()}` };
      ringLines.push(l);
      layersCtl.addOverlay(l.group, `<span class="ring-li" style="--c:${color}"><i class="${kind}"></i>${esc(l.label)}</span>`);
      const want = ringWanted.has(lineKey(l)) ? ringWanted.get(lineKey(l)) : ck === c0;
      if (want) l.group.addTo(map);
    }
  }
  ringsQuiet = false;
  ringTable();
  ringLines.filter((l) => map.hasLayer(l.group)).forEach(loadLine);
}
async function loadLine(l) {
  if (l.loaded || !study) return;
  l.loaded = true;
  const sid = study.id, k = `${sid}|${pairKey(l.ck, l.mk)}`;
  if (!ringContours.has(k)) {
    try { ringContours.set(k, await api("GET", `/api/coverage/${sid}/contours?cls=${encodeURIComponent(l.ck)}&mode=${encodeURIComponent(l.mk)}`)); }
    catch { l.loaded = false; return; }
  }
  if (!ringLines.includes(l)) return;   // a newer study took over
  const lines = ringContours.get(k)[l.kind];
  if (!lines?.length) return;
  const style = l.kind === "usable" ? { color: l.color, weight: 3.5, dashArray: "9 7", lineCap: "butt" } : { color: l.color, weight: 4 };
  // dark halo, then a white casing, under the colored line: it reads on terrain, water, towns and the
  // coverage colors alike (the casing stays solid under dashed lines, so the dashes don't vanish)
  L.polyline(lines, { interactive: false, color: "#000", weight: style.weight + 6, opacity: 0.45, smoothFactor: 1.5, renderer: outlineRenderer }).addTo(l.group);
  L.polyline(lines, { interactive: false, color: "#fff", weight: style.weight + 3, opacity: 1, smoothFactor: 1.5, renderer: outlineRenderer }).addTo(l.group);
  L.polyline(lines, { interactive: false, smoothFactor: 1.5, renderer: outlineRenderer, ...style }).addTo(l.group);
  // one label, on the outline's northernmost point (usable) or southernmost (reliable)
  const at = lines.flat().reduce((a, b) => ((l.kind === "usable" ? b[0] > a[0] : b[0] < a[0]) ? b : a));
  L.marker(at, { interactive: false, keyboard: false, zIndexOffset: 600, icon: L.divIcon({ className: "ring-label-icon", iconSize: [0, 0],
    html: `<span class="ring-label" style="color:${l.color}">${esc(l.label)}</span>` }) }).addTo(l.group);
}
map.on("overlayadd overlayremove", (e) => {
  if (ringsQuiet) return;
  const l = ringLines.find((x) => x.group === e.layer); if (!l) return;
  ringWanted.set(lineKey(l), e.type === "overlayadd");
  if (e.type === "overlayadd") loadLine(l);
  ringTable(); renderEdge();
});
function setLine(l, on) {
  ringWanted.set(lineKey(l), on);
  ringsQuiet = true;
  if (on) { l.group.addTo(map); loadLine(l); } else l.group.remove();
  ringsQuiet = false;
  layersCtl._update?.();   // keep the layer menu's checkboxes in step
  ringTable(); renderEdge();
}
// Results: a row per station type x mode in its color, with its own Reliable and Usable switches.
function ringTable() {
  const el = $("#ring-caption"); if (!el || !ringLines.length) return;
  const rows = ringPairs().map(([ck, mk]) => {
    const ls = KINDS.map(([kind]) => ringLines.find((l) => l.ck === ck && l.mk === mk && l.kind === kind));
    const c = study.classes.find((k) => k.key === ck), m = modeOf(mk);
    return `<tr><td><span class="ring-li" style="--c:${ls[0].color}">${esc(c.name)} · ${esc(m.name)}</span></td>` +
      ls.map((l) => `<td><input type="checkbox" data-l="${esc(lineKey(l))}" ${map.hasLayer(l.group) ? "checked" : ""} aria-label="${esc(l.label)}"></td>`).join("") + "</tr>";
  });
  const allOn = (kind) => ringLines.filter((l) => l.kind === kind).every((l) => map.hasLayer(l.group));
  el.innerHTML = `<table class="ring-table"><thead><tr><th>Coverage outlines</th>` +
    KINDS.map(([kind, kname]) => `<th><label title="All ${kname.toLowerCase()} lines on or off"><span>${kname}</span><span class="ring-li" style="--c:#3a4250"><i class="${kind}"></i></span><input type="checkbox" data-all="${kind}" ${allOn(kind) ? "checked" : ""}></label></th>`).join("") +
    `</tr></thead><tbody>${rows.join("")}</tbody></table>`;
  el.querySelectorAll("input[data-l]").forEach((b) => (b.onchange = () => setLine(ringLines.find((l) => lineKey(l) === b.dataset.l), b.checked)));
  el.querySelectorAll("input[data-all]").forEach((b) => (b.onchange = () => ringLines.filter((l) => l.kind === b.dataset.all).forEach((l) => setLine(l, b.checked))));
}

function renderCellDetail() {
  const v = $("#d-mode").value, el = $("#cell-detail");
  if (!v.startsWith("cm:")) { el.innerHTML = ""; return; }
  const [, ck, mk] = v.split(":");
  const x = cellOf(ck, mk), m = modeOf(mk), c = study.classes.find((k) => k.key === ck);
  if (!x) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="cls on">
    <div class="cls-h"><b>${esc(c.name)} · ${esc(m.name)}</b></div>
    <div class="meta">${esc(c.power_w)} W · ${esc(c.gain_dbi)} dBi · ${fmtLen(c.height_m)} · needs ${esc(m.required_dbm)} dBm ${esc(DIR_TEXT[m.direction])}</div>
    <div>Reliable to ${rangeText(x.solid_km)} · usable to ${rangeText(x.usable_km)} · scattered spots out to ≈ ${fmtDist(x.far_km, 1)}</div>
    <div class="meta">Works over ${fmtArea(x.area_km2)} in all</div>
    ${m.note ? `<div class="meta">${esc(m.note)}</div>` : ""}
    ${x.note ? `<div class="note">${esc(x.note)}</div>` : ""}
  </div>
  <p class="hint" style="margin:4px 0 0">Reliable = on average at least ${Math.round((study.criteria?.target ?? 0.9) * 100)}% of places at that distance reach the criterion (TIA TSB-88); usable = at least half; scattered spots = the farthest 2% of places that work (hilltops and the like).</p>`;
}

function fillModeSelect() {
  const co = $('#d-mode option[value="coord"]');
  co.hidden = co.disabled = !study?.coord;
  for (const v of ["best", "overlap"]) { const o = $(`#d-mode option[value="${v}"]`); o.hidden = o.disabled = !(study?.sites.length > 1); }
  const og = $("#d-mode-cm");
  og.innerHTML = study ? study.modes.map((m) => study.classes.map((c) => `<option value="cm:${c.key}:${m.key}">${esc(c.name)} · ${esc(m.name)}</option>`).join("")).join("") : "";
}
function renderSummary() {
  renderMatrix(); renderEdge(); renderByDist(); renderCoord();
  $("#summary").innerHTML = `Area at or above threshold: <b>${fmtArea(study.covered_km2)}</b>
    <table>${study.sites.map((s) => `<tr><td>${esc(s.name)}</td><td>${fmtArea(s.area_km2)}</td>${study.sites.length > 1 ? `<td title="Area where this site is the strongest one">${fmtArea(s.best_server_km2)} strongest</td>` : ""}</tr>`).join("")}</table>
    ${study.auto_radius ? `<p class="hint">Study radius <b>${fmtDist(study.radius_km, 0)}</b>, sized automatically: coverage thins to its fringe about ${fmtDist(study.auto_radius.reach_km, 0)} out` +
      (study.auto_radius.beyond ? `, and may go past the ${fmtDist(study.auto_radius.probe_km, 0)} the quick look checks.` : ".") + `</p>` : ""}
    <p class="hint">Cells ${fmtLen(study.resolution_m)} · terrain z${study.dem_zoom} · ${study.elapsed_s} s</p>`;
}
["#d-mode", "#d-min", "#d-max", "#d-step"].forEach((s) => $(s).addEventListener("change", showOverlay));
$("#d-opacity").addEventListener("input", () => overlay && overlay.setOpacity(+$("#d-opacity").value));
$("#btn-kmz").onclick = () => { if (study) location.href = `/api/coverage/${study.id}.kmz?${displayQuery()}`; };

// Hover readout: a box that follows the cursor (flipping away from the map's edges) with the
// coordinates at once and the study's levels a moment later. Listens on the map's own element, so
// it keeps working over pins, outlines and labels, and drops any answer for a spot already left.
let hoverTimer, hoverSeq = 0, hoverAbort = null, hoverPt = null;
function placeReadout(x, y) {
  const ro = $("#readout"), box = $("#mapwrap").getBoundingClientRect();
  const w = ro.offsetWidth, h = ro.offsetHeight, gap = 18;
  let left = x + gap, top = y + gap;
  if (left + w > box.width - 6) left = x - gap - w;
  if (top + h > box.height - 40) top = y - gap - h;   // keep clear of the scale bar and attribution
  ro.style.left = Math.max(6, left) + "px"; ro.style.top = Math.max(6, top) + "px";
}
function hoverAt(ev) {
  if (ev.target.closest?.(".leaflet-control, .leaflet-popup")) { hideReadout(); return; }
  const ro = $("#readout"), box = $("#mapwrap").getBoundingClientRect();
  const x = ev.clientX - box.left, y = ev.clientY - box.top;
  const ll = map.containerPointToLatLng([x, y]);
  const head = `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)} · ${maidenhead(ll.lat, ll.lng, 8)}`;
  hoverPt = [x, y];
  ro.style.display = "block";
  ro.textContent = head;   // levels are added below once they arrive
  placeReadout(x, y);
  clearTimeout(hoverTimer); hoverAbort?.abort();
  if (!study || study.gone) return;
  const sid = study.id;
  hoverTimer = setTimeout(async () => {
    const seq = ++hoverSeq;
    hoverAbort = new AbortController();
    try {
      const res = await fetch(`/api/coverage/${sid}/at?lat=${ll.lat}&lon=${ll.lng}`, { signal: hoverAbort.signal });
      if (res.status === 404) { studyGone(); return; }
      const r = await res.json();
      if (seq !== hoverSeq || ro.style.display === "none") return;
      const lines = (r.values || []).slice(0, 5).map((v) => `${v.name.padEnd(14).slice(0, 14)} ${v.dbm.toFixed(1).padStart(7)} dBm  ${v.s.padEnd(13)} ${v.uv < 1 ? v.uv.toFixed(2) : v.uv.toFixed(1)} µV`);
      if (r.modes?.length) {
        // station-type names wrap onto a second header line (word by word) so every column keeps its width
        const wrap = (n) => { const w = n.split(" "); let a = w.shift(); while (w.length && (a + " " + w[0]).length <= 10) a += " " + w.shift(); return [a.slice(0, 10), w.join(" ").slice(0, 10)]; };
        const heads = r.modes[0].classes.map((c) => wrap(c.name));
        lines.push("".padEnd(15) + heads.map((h) => h[0].padEnd(11)).join(""));
        if (heads.some((h) => h[1])) lines.push("".padEnd(15) + heads.map((h) => h[1].padEnd(11)).join(""));
        for (const m of r.modes) lines.push(m.name.slice(0, 14).padEnd(15) + m.classes.map((c) => `${c.ok ? "✓" : "✗"} ${c.reliability != null ? Math.round(c.reliability * 100) + "%" : (c.margin_db >= 0 ? "+" : "") + c.margin_db.toFixed(0) + " dB"}`.padEnd(11)).join(""));
      }
      if (!res.ok) return;
      ro.textContent = lines.length ? [head, ...lines].join("\n") : head;
      placeReadout(...hoverPt);
    } catch {}
  }, 60);
}
function hideReadout() { clearTimeout(hoverTimer); hoverAbort?.abort(); $("#readout").style.display = "none"; }
map.getContainer().addEventListener("mousemove", hoverAt);
map.getContainer().addEventListener("mouseleave", hideReadout);
map.on("movestart zoomstart", hideReadout);

// ---------------------------------------------------------------- path profile
function clearProfilePoints() {
  pf.pts.forEach((m) => m.remove()); pf.pts = [];
  if (pf.line) { pf.line.remove(); pf.line = null; }
  pf.a = pf.b = null;
}
function endpoint(pt, site) {
  const st = readSettings();
  return site ? effSite(site) : { lat: pt.lat, lon: pt.lon, name: `${pt.lat.toFixed(4)}, ${pt.lon.toFixed(4)}`, height_m: st.rx.height_m,
    gain_dbi: st.rx.gain_dbi, loss_db: st.rx.loss_db, threshold_dbm: st.rx.threshold_dbm };
}
function profileClick(pt, site) {
  // A double-click lands two clicks on the same spot; ignore the repeat.
  if (pf.a && !pf.b && map.latLngToContainerPoint([pf.a.lat, pf.a.lon]).distanceTo(map.latLngToContainerPoint([pt.lat, pt.lon])) < 6) return;
  const ep = endpoint(pt, site);
  pf.pts.push(L.circleMarker([pt.lat, pt.lon], { radius: 6, color: "#111", weight: 2, fillColor: "#fff", fillOpacity: 1 }).addTo(map));
  if (!pf.a) { pf.a = ep; status("Now click the other end", "", 0); return; }
  pf.b = ep;
  finishProfile();
}
function finishProfile() {
  pf.line = L.polyline([[pf.a.lat, pf.a.lon], [pf.b.lat, pf.b.lon]], { color: "#111", weight: 2, dashArray: "6 5" }).addTo(map);
  if (tool === "profile") setTool(null);
  status("");
  setMetric($("#pf-ha"), pf.a.height_m); setMetric($("#pf-hb"), pf.b.height_m);
  runProfile();
}
// A profile between two known points (Links results and the like): no clicking, no double-click guard.
function profileBetween(a, b) {
  clearProfilePoints();
  const mk = (p) => L.circleMarker([p.lat, p.lon], { radius: 6, color: "#111", weight: 2, fillColor: "#fff", fillOpacity: 1 }).addTo(map);
  pf.pts.push(mk(a), mk(b));
  pf.a = a; pf.b = b;
  finishProfile();
}
async function runProfile() {
  if (!pf.a || !pf.b) return;
  pf.a.height_m = inMetric($("#pf-ha")) ?? pf.a.height_m; pf.b.height_m = inMetric($("#pf-hb")) ?? pf.b.height_m;
  const st = readSettings();
  $("#drawer").hidden = false;
  $("#pf-title").textContent = `${pf.a.name} → ${pf.b.name}`;
  $("#pf-stats").innerHTML = "Computing…";
  try {
    pf.data = await api("POST", "/api/profile", { a: pf.a, b: pf.b, model: st.model, rx: st.rx });
    drawProfile(); profileStats();
  } catch (err) { $("#pf-stats").innerHTML = `<span class="bad">${esc(err.message)}</span>`; }
}
$("#pf-ha").addEventListener("change", runProfile);
$("#pf-hb").addEventListener("change", runProfile);
$("#pf-swap").onclick = () => { [pf.a, pf.b] = [pf.b, pf.a]; setMetric($("#pf-ha"), pf.a.height_m); setMetric($("#pf-hb"), pf.b.height_m); runProfile(); };
$("#pf-close").onclick = () => { $("#drawer").hidden = true; clearProfilePoints(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#drawer").hidden && !tool && $("#editor").hidden) { $("#drawer").hidden = true; clearProfilePoints(); } });
window.addEventListener("resize", () => pf.data && !$("#drawer").hidden && drawProfile());

function budgetRow(label, b) {
  if (!b) return "";
  return `<tr><td class="k">${label}</td><td>${b.dbm} dBm · ${b.s} · <span class="${b.margin_db >= 0 ? "ok" : "bad"}">${b.margin_db >= 0 ? "+" : ""}${b.margin_db} dB</span></td></tr>`;
}
function profileStats() {
  const d = pf.data;
  const fz = d.worst_fresnel;
  const clr = d.obstructed ? `<span class="bad">Obstructed</span>` : fz != null && fz < 0.6 ? `<span class="bad">Fresnel ${Math.round(fz * 100)}%</span>` : `<span class="ok">Clear (${fz == null ? "—" : Math.round(fz * 100) + "%"} F1)</span>`;
  $("#pf-stats").innerHTML = `<table>
    <tr><td class="k">Distance</td><td>${fmtDist(d.distance_km)} (${imp() ? trim(d.distance_km, 2) + " km" : trim(d.distance_km * MI, 2) + " mi"})</td></tr>
    <tr><td class="k">Azimuth A→B / B→A</td><td>${d.az_ab}° / ${d.az_ba}°</td></tr>
    <tr><td class="k">Elevation angle A→B</td><td>${d.elev_angle_ab}°</td></tr>
    <tr><td class="k">Ground A / B</td><td>${fmtLen(d.ground_a)} / ${fmtLen(d.ground_b)}</td></tr>
    <tr><td class="k">Path</td><td>${clr}</td></tr>
    <tr><td class="k">Worst clearance at</td><td>${fmtDist(d.worst_at_km)}</td></tr>
    <tr><td class="k">Frequency</td><td>${mhz4(d.freq_mhz)} MHz</td></tr>
    <tr><td class="k">Free-space loss</td><td>${d.fspl_db} dB</td></tr>
    <tr><td class="k">ITM path loss</td><td><b>${d.loss_db} dB</b></td></tr>
    <tr><td class="k">Excess over free space</td><td>${d.excess_db} dB</td></tr>
    ${d.clutter_a_db || d.clutter_b_db ? `<tr><td class="k">Trees / buildings A / B</td><td>${d.clutter_a_db} / ${d.clutter_b_db} dB</td></tr>` : ""}
    ${d.noise_db ? `<tr><td class="k">Local noise penalty</td><td>+${d.noise_db} dB</td></tr>` : ""}
    <tr><td class="k">ITM mode</td><td>${esc(d.mode)}</td></tr>
    ${budgetRow("RX at B (A transmits)", d.ab)}
    ${budgetRow("RX at A (B transmits)", d.ba)}
  </table><p class="hint">Earth bulge drawn for k = 4/3. Terrain ${fmtLen(d.dem_m)}.</p>`;
}

function drawProfile() {
  const raw = pf.data, svg = $("#pf-chart");
  const kx = imp() ? MI / 1000 : 1 / 1000, ky = imp() ? FT : 1;   // meters -> axis units
  const d = { dist: raw.dist.map((v) => v * kx), terrain: raw.terrain.map((v) => v * ky), los: raw.los.map((v) => v * ky), f1: raw.f1.map((v) => v * ky) };
  const W = svg.clientWidth || 800, H = svg.clientHeight || 250;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const m = { l: 52, r: 14, t: 12, b: 26 };
  const n = d.dist.length, D = d.dist[n - 1];
  const lo = d.los.map((v, i) => v - d.f1[i]), hi = d.los.map((v, i) => v + d.f1[i]);
  let ymin = Math.min(...d.terrain, ...lo), ymax = Math.max(...d.terrain, ...hi);
  const pad = (ymax - ymin) * 0.08 || 10; ymin -= pad; ymax += pad;
  const X = (x) => m.l + (x / D) * (W - m.l - m.r), Y = (y) => H - m.b - ((y - ymin) / (ymax - ymin)) * (H - m.t - m.b);
  const path = (arr) => arr.map((v, i) => `${i ? "L" : "M"}${X(d.dist[i]).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const ground = `${path(d.terrain)}L${X(D)},${H - m.b}L${X(0)},${H - m.b}Z`;
  // obstruction segments: terrain above the LOS ray
  let obs = "";
  for (let i = 0; i < n; i++) if (d.terrain[i] > d.los[i]) obs += `<line x1="${X(d.dist[i])}" x2="${X(d.dist[i])}" y1="${Y(d.terrain[i])}" y2="${Y(d.los[i])}" stroke="#d32f2f" stroke-width="2"/>`;
  const ticks = (a, b, k) => { const s = Math.pow(10, Math.floor(Math.log10((b - a) / k))); const st = [1, 2, 5, 10].map((x) => x * s).find((x) => (b - a) / x <= k); const out = []; for (let v = Math.ceil(a / st) * st; v <= b; v += st) out.push(+v.toFixed(6)); return out; };
  const xt = ticks(0, D, 10).map((k) => `<line x1="${X(k)}" x2="${X(k)}" y1="${m.t}" y2="${H - m.b}" stroke="#0001"/><text x="${X(k)}" y="${H - 8}" text-anchor="middle">${k}</text>`).join("");
  const yt = ticks(ymin, ymax, 6).map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#0001"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join("");
  svg.innerHTML = `<style>text{font:11px system-ui;fill:#677285}</style>${xt}${yt}
    <path d="${ground}" fill="#c9b48f" stroke="#8a6d3b" stroke-width="1"/>
    <path d="${path(hi)}" fill="none" stroke="#1f6feb" stroke-dasharray="4 4" stroke-width="1"/>
    <path d="${path(lo)}" fill="none" stroke="#1f6feb" stroke-dasharray="4 4" stroke-width="1"/>
    <path d="${path(d.los.map((v, i) => v - 0.6 * d.f1[i]))}" fill="none" stroke="#1f6feb" stroke-opacity=".35" stroke-width="1"/>
    ${obs}
    <path d="${path(d.los)}" fill="none" stroke="#e6194b" stroke-width="1.8"/>
    <line x1="${X(0)}" x2="${X(0)}" y1="${Y(d.terrain[0])}" y2="${Y(d.los[0])}" stroke="#111" stroke-width="3"/>
    <line x1="${X(D)}" x2="${X(D)}" y1="${Y(d.terrain[n - 1])}" y2="${Y(d.los[n - 1])}" stroke="#111" stroke-width="3"/>
    <text x="${m.l + 4}" y="${m.t + 10}">${imp() ? "ft ASL · mi" : "m ASL · km"} →   red: line of sight · blue dashed: 1st Fresnel zone · faint: 60% F1</text>`;
}

// ---------------------------------------------------------------- environment hint
async function envHint() {
  const f = num($("#m-freq").value, 146);
  const ht = readClasses().map((c) => (+c.height_m).toFixed(3));
  try {
    const e = await api("GET", `/api/environment?freq_mhz=${f}&heights=${ht.join(",")}`);
    const cl = e.clutter[$("#m-clutter").value], nz = e.noise[$("#m-noise").value];
    const losses = readClasses().map((c, i) => `${c.name} ${cl.loss_db[i] ?? 0} dB`).join(", ");
    const bl = readClasses().some((c) => c.indoor) ? (await api("GET", `/api/coord-levels?f=${f}`)).building_loss_db : null;
    $("#env-hint").textContent = ($("#m-clutter").value === "none" ? "Terrain only: trees and buildings are not counted. " :
      `Loss through ${cl.label.toLowerCase()} clutter (about ${fmtLen(cl.height_m)} tall) at ${mhz4(f)} MHz: ${losses}. `) +
      (bl != null ? `Indoors adds about ${bl} dB of building loss (ITU-R P.2109, typical older building). ` : "") +
      (nz.penalty_db ? `Local noise means every mode needs ${nz.penalty_db} dB more signal.` : "No extra noise allowance.");
  } catch { $("#env-hint").textContent = ""; }
}
["#m-clutter", "#m-noise", "#m-freq"].forEach((id) => $(id).addEventListener("change", envHint));
$("table.stations").addEventListener("change", envHint);

// ---------------------------------------------------------------- compare
const CMP_HINT = "Run another study (e.g. a different antenna height or band), then pick the earlier one here to see coverage gained and lost.";
const studyHistory = [];
function rememberStudy(on, st) {
  const names = on.map((s) => s.name).join(", ");
  const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  studyHistory.unshift({ id: study.id, label: `${t} · ${names.length > 34 ? names.slice(0, 33) + "…" : names} · ${mhz4(st.model.freq_mhz)} MHz · ${fmtLen(on[0].height_m)}` });
  studyHistory.splice(12);
  const sel = $("#cmp-with");
  sel.innerHTML = `<option value="">— nothing —</option>` + studyHistory.slice(1).map((h) => `<option value="${h.id}">${esc(h.label)}</option>`).join("");
  sel.value = "";
}
$("#cmp-with").addEventListener("change", showOverlay);
async function showCompare() {
  const v = $("#d-mode").value;
  const view = v === "signal" || v.startsWith("cm:") ? v : "signal";
  const q = new URLSearchParams({ a: $("#cmp-with").value, b: study.id, view }).toString();
  try {
    const r = await api("GET", `/api/compare?${q}`);
    const url = `/api/compare.png?${q}`;
    if (overlay) overlay.setUrl(url); else overlay = L.imageOverlay(url, r.bounds, { opacity: +$("#d-opacity").value, interactive: false, pane: "coverage" }).addTo(map);
    overlay.setBounds(L.latLngBounds(r.bounds));
    $("#legend").innerHTML = r.legend.map((l) => `<div class="lg"><i style="background:${esc(l.color)}"></i>${esc(l.label)}</div>`).join("");
    const net = r.gained_km2 - r.lost_km2;
    $("#cmp-hint").innerHTML = `Comparing ${view === "signal" ? "signal above threshold" : esc($("#d-mode").selectedOptions[0]?.textContent || view)}:
      gained <b>${fmtArea(r.gained_km2)}</b>, lost <b>${fmtArea(r.lost_km2)}</b> (net ${net >= 0 ? "+" : "−"}${fmtArea(Math.abs(net))}).
      ${v === "best" || v === "overlap" ? "Pick Signal or a station type × mode view to compare it." : ""}`;
    $("#mode-hint").textContent = "";
    renderSummary();
  } catch (err) { status(err.message, "err", 6000); $("#cmp-with").value = ""; showOverlay(); }
}

// ---------------------------------------------------------------- report
$("#btn-report").onclick = () => {
  if (!study) return;
  const q = new URLSearchParams({ id: study.id, mode: $("#d-mode").value, units });
  window.open(`/static/report.html?${q}`, "_blank");
};

// ---------------------------------------------------------------- link planner
function linkSets() {
  const groups = [...new Set(sites.map((s) => s.group || "Ungrouped"))];
  const cur = $("#lk-set").value;
  $("#lk-set").innerHTML = `<option value="pair">Two locations (point to point)</option><option value="tx">Study sites (${sites.filter(isTx).length})</option><option value="all">All locations (${sites.length})</option>` +
    groups.map((g) => `<option value="g:${esc(g)}">Group: ${esc(g)} (${sites.filter((s) => (s.group || "Ungrouped") === g).length})</option>`).join("");
  if (cur) $("#lk-set").value = cur;
  const opts = [...sites].sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
  for (const id of ["#lk-a", "#lk-b"]) { const v = $(id).value; $(id).innerHTML = opts; if (v) $(id).value = v; }
  if (!$("#lk-b").value || $("#lk-b").value === $("#lk-a").value) $("#lk-b").selectedIndex = Math.min(1, sites.length - 1);
  lkPairSync();
  $("#lk-assume").innerHTML = linksAssume();
  $("#lk-mode").innerHTML = readModes().map((m) => `<option value="${m.key}">${esc(m.name)} (needs ${m.required_dbm} dBm)</option>`).join("");
}

let linkData = null;
// Each location in a link check can have its own radio (remembered in this browser); unset ones use
// the Study tab's radio. Antenna heights always come from the location.
const lkRadios = JSON.parse(localStorage.getItem("propmap.linkRadios") || "{}");
function linkSite(s) {
  const e = effSite(s), r = radios.find((x) => x.id === lkRadios[s.id]);
  if (!r) return { ...e, radio: txRadio()?.name || "Study tab radio" };
  return { id: e.id, name: e.name, group: e.group, color: e.color, lat: e.lat, lon: e.lon, height_m: e.height_m, radio: r.name,
    freq_mhz: num(r.freq_mhz) ?? e.freq_mhz, power_w: num(r.power_w, 0), gain_dbi: num(r.gain_dbi, 0), loss_db: num(r.loss_db, 0),
    duplexer_db: r.kind === "repeater" ? num(r.duplexer_db, 0) : 0 };
}
function linkSetSites() {
  const sel = $("#lk-set").value;
  if (sel === "pair") return [sites.find((x) => x.id === $("#lk-a").value), sites.find((x) => x.id === $("#lk-b").value)].filter(Boolean);
  return sel === "tx" ? sites.filter(isTx) : sel === "all" ? sites : sites.filter((s) => "g:" + (s.group || "Ungrouped") === sel);
}
function linksAssume() {
  const r = txRadio(), e = effSite({ id: null, lat: 0, lon: 0 });
  return `Study tab radio = ${r ? esc(r.name) : "the Study tab's transmitter"} (${fmtMHz(e.freq_mhz)} · ${e.power_w} W). ` +
    `Antenna heights come from each location. Each direction is worked out at the transmitting radio's frequency.`;
}
function renderLinkRadios() {
  const list = linkSetSites().slice(0, 40);
  const mine = radios.filter((r) => !r.template), tpl = radios.filter((r) => r.template);
  const opt = (r) => `<option value="${esc(r.id)}">${esc(r.name)} · ${mhz4(r.freq_mhz)} · ${r.power_w} W</option>`;
  const opts = `<option value="">Study tab radio</option>` + (mine.length ? `<optgroup label="My radios">${mine.map(opt).join("")}</optgroup>` : "") +
    `<optgroup label="Templates">${[...tpl].sort((a, b) => +a.freq_mhz - +b.freq_mhz || a.name.localeCompare(b.name)).map(opt).join("")}</optgroup>`;
  $("#lk-radios").innerHTML = list.length ? `<div class="lk-radios-h">Radio at each location</div>` + list.map((x) =>
    `<label class="lk-radio"><span>${esc(x.name)}</span><select data-id="${esc(x.id)}">${opts}</select></label>`).join("") : "";
  $("#lk-radios").querySelectorAll("select").forEach((el) => {
    el.value = lkRadios[el.dataset.id] || ""; if (el.value !== (lkRadios[el.dataset.id] || "")) el.value = "";
    el.onchange = () => {
      if (el.value) lkRadios[el.dataset.id] = el.value; else delete lkRadios[el.dataset.id];
      localStorage.setItem("propmap.linkRadios", JSON.stringify(lkRadios));
    };
  });
}
function lkPairSync() {
  const pair = $("#lk-set").value === "pair";
  $("#lk-a-l").hidden = $("#lk-b-l").hidden = !pair;
  $("#lk-hint").textContent = pair ? "Shows the link both ways here; the path profile has the terrain and Fresnel zone." : "Results open below the map. Click a link for its path profile.";
  if (!pair) $("#lk-pair").innerHTML = "";
  renderLinkRadios();
}
$("#lk-a").addEventListener("change", renderLinkRadios);
$("#lk-b").addEventListener("change", renderLinkRadios);
$("#lk-set").addEventListener("change", lkPairSync);
$("#btn-links").onclick = async () => {
  const sel = $("#lk-set").value;
  if (sel === "pair") return checkPair();
  const list = linkSetSites().map(linkSite);
  if (list.length < 2) { status("Pick a set with at least two locations", "err", 3000); return; }
  const m = readModes().find((x) => x.key === $("#lk-mode").value);
  $("#btn-links").disabled = true; busy(`Checking ${list.length * (list.length - 1) / 2} links…`, `links:${list.length}`);
  try {
    linkData = await api("POST", "/api/links", { sites: list, model: readSettings().model, required_dbm: m.required_dbm });
    linkData.list = list; linkData.modeName = m.name; linkData.assume = linksAssume();
    busyDone(); renderLinks(); status("");
  } catch (err) { status(err.message, "err", 6000); }
  finally { $("#btn-links").disabled = false; }
};
async function checkPair() {
  const a = sites.find((x) => x.id === $("#lk-a").value), b = sites.find((x) => x.id === $("#lk-b").value);
  if (!a || !b || a === b) { status("Pick two different locations", "err", 3000); return; }
  const m = readModes().find((x) => x.key === $("#lk-mode").value);
  const ea = linkSite(a), eb = linkSite(b);
  $("#btn-links").disabled = true; busy("Checking the link…", "link");
  try {
    const d = await api("POST", "/api/links", { sites: [ea, eb], model: readSettings().model, required_dbm: m.required_dbm });
    busyDone(); const l = d.links[0]; status("");
    const row = (from, to, dbm, mg) => `<tr><td>${esc(from)} → ${esc(to)}</td><td>${dbm == null ? "no TX power" : `${dbm} dBm`}</td>
      <td style="background:${marginColor(mg)}">${mg == null ? "—" : `${mg >= 0 ? "+" : ""}${mg.toFixed(1)} dB`}</td></tr>`;
    const worst = Math.min(l.ab_margin ?? Infinity, l.ba_margin ?? Infinity);
    const verdict = !isFinite(worst) ? "" : worst >= 20 ? "Solid link." : worst >= 10 ? "Good link." : worst >= 0 ? "Works, but may fade." : "Won't work reliably.";
    $("#lk-pair").innerHTML = `<div class="cls on"><div class="cls-h"><b>${esc(a.name)} ↔ ${esc(b.name)}</b></div>
      <div class="meta">${fmtDist(l.distance_km, 1)} · path loss ${l.loss_db} dB · ${esc(l.path)} path · ${esc(m.name)} needs ${d.need_dbm} dBm</div>
      ${[[a, ea], [b, eb]].map(([x, e]) => `<div class="meta"><b>${esc(x.name)}</b>: ${esc(e.radio)} · ${fmtMHz(e.freq_mhz)} · ${e.power_w} W · ${e.gain_dbi} dBi · ${e.loss_db} dB loss · ${fmtLen(e.height_m)} antenna</div>`).join("")}
      ${Math.abs(ea.freq_mhz - eb.freq_mhz) > 0.1 * Math.min(ea.freq_mhz, eb.freq_mhz) ? `<div class="meta bad">The two radios are on different bands: each direction is worked out at its transmitter's frequency, but they couldn't talk to each other.</div>` : ""}
      <table class="bydist"><thead><tr><th>Direction</th><th>Received</th><th>Margin</th></tr></thead><tbody>
      ${row(a.name, b.name, l.ab_dbm, l.ab_margin)}${row(b.name, a.name, l.ba_dbm, l.ba_margin)}</tbody></table>
      <div style="margin-top:4px"><b>${verdict}</b></div>
      <div class="row gap" style="margin-top:6px"><button class="small" id="lk-pf">Show path profile</button></div></div>`;
    $("#lk-pf").onclick = () => profileBetween(endpoint({ lat: ea.lat, lon: ea.lon }, ea), endpoint({ lat: eb.lat, lon: eb.lon }, eb));
  } catch (err) { status(err.message, "err", 6000); }
  finally { $("#btn-links").disabled = false; }
}
function marginColor(mg) {
  if (mg == null) return "#eef1f5";
  return mg >= 20 ? "#bfe8c9" : mg >= 10 ? "#d9f0c4" : mg >= 0 ? "#fff1c2" : mg >= -10 ? "#ffd9bf" : "#fbcaca";
}
function renderLinks() {
  const d = linkData;
  const cell = {};
  for (const l of d.links) { cell[`${l.a},${l.b}`] = { l, mg: l.ab_margin, dbm: l.ab_dbm }; cell[`${l.b},${l.a}`] = { l, mg: l.ba_margin, dbm: l.ba_dbm }; }
  $("#lk-title").textContent = `Links · ${d.modeName}`;
  $("#lk-sub").innerHTML = `Row transmits, column receives. Cell = fade margin over ${d.need_dbm} dBm${d.noise_db ? ` (incl. +${d.noise_db} dB noise)` : ""}.<br>${d.assume}`;
  $("#lk-table").innerHTML = `<table class="links"><thead><tr><th></th>${d.sites.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr></thead><tbody>
    ${d.sites.map((a, i) => `<tr><th>${esc(a.name)}</th>${d.sites.map((b, j) => {
      if (i === j) return `<td class="self"></td>`;
      const c = cell[`${i},${j}`];
      if (!c) return `<td class="self">—</td>`;
      const t = `${a.name} (${d.list[i].radio}) → ${b.name} (${d.list[j].radio})\n${fmtDist(c.l.distance_km, 1)} · loss ${c.l.loss_db} dB · ${c.l.path} path` + (c.dbm != null ? `\nreceived ${c.dbm} dBm` : "\n(no TX power set)");
      return `<td data-i="${i}" data-j="${j}" style="background:${marginColor(c.mg)}" title="${esc(t)}">${c.mg == null ? "—" : (c.mg >= 0 ? "+" : "") + c.mg.toFixed(0)}${c.l.path === "clear" ? " ◦" : ""}</td>`;
    }).join("")}</tr>`).join("")}</tbody></table>
    <p class="hint">◦ = clear line of sight with 60% Fresnel clearance. Green ≥ +10 dB is a solid link; yellow 0 … +10 dB works but may fade; orange/red won't work reliably. Hover a cell for distance and loss.</p>`;
  $("#links-drawer").hidden = false; $("#drawer").hidden = true;
  $("#lk-table").querySelectorAll("td[data-i]").forEach((td) => (td.onclick = () => {
    const a = d.list[+td.dataset.i], b = d.list[+td.dataset.j];
    $("#links-drawer").hidden = true;
    clearProfilePoints();
    profileBetween(endpoint({ lat: a.lat, lon: a.lon }, a), endpoint({ lat: b.lat, lon: b.lon }, b));
  }));
}
$("#lk-close").onclick = () => ($("#links-drawer").hidden = true);

// ---------------------------------------------------------------- best spot
$("#btn-spot").onclick = () => setTool("area");
let areaA = null, areaRect = null, areaBounds = null;
const spotLayer = L.layerGroup().addTo(map);
// Start over: drop the drawn area, the numbered markers and the dialog.
function clearSpots() {
  map.off("mousemove", areaMove); areaA = null; areaBounds = null;
  if (areaRect) { areaRect.remove(); areaRect = null; }
  spotLayer.clearLayers();
  $("#spot-dialog").hidden = true; $("#sp-results").innerHTML = "";
}
function clearAreaDraft() { if (!areaBounds && areaRect) { areaRect.remove(); areaRect = null; } areaA = null; map.off("mousemove", areaMove); }
function areaMove(e) {
  if (!areaA) return;
  const b = L.latLngBounds(areaA, e.latlng);
  if (areaRect) areaRect.eachLayer((r) => r.setBounds(b));
  else areaRect = L.featureGroup([   // loud dashed outline on a white casing, like the range rings, so it reads on any terrain
    L.rectangle(b, { color: "#fff", weight: 6, opacity: 0.9, fill: false, interactive: false }),
    L.rectangle(b, { color: "#ff1493", weight: 3, dashArray: "10 6", fillColor: "#ff1493", fillOpacity: 0.07, interactive: false }),
  ]).addTo(map);
}
function areaClick(ll) {
  if (!areaA) {
    spotLayer.clearLayers(); if (areaRect) { areaRect.remove(); areaRect = null; } areaBounds = null;
    areaA = ll; map.on("mousemove", areaMove); status("Now click the opposite corner", "", 0); return;
  }
  areaMove({ latlng: ll });
  const b = L.latLngBounds(areaA, ll);
  areaBounds = [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]];
  map.off("mousemove", areaMove); areaA = null;
  setTool(null); openSpotDialog();
  map.fitBounds(b, { paddingTopLeft: [30, 30], paddingBottomRight: [500, 30], maxZoom: map.getZoom() });   // keep the area clear of the panel
}
// Before a search the button says Search; once results are listed it re-runs the same area with the settings above.
function spGoLabel(done) {
  $("#sp-go").textContent = done ? "Search again" : "Search"; $("#sp-go").classList.toggle("primary", !done);
  $("#sp-go").title = done ? "Run the search again over the same area with the settings above (to draw a new area, click ⌖ Best spot)" : "Rank the hilltops in the area you drew";
}
function openSpotDialog() {
  $("#sp-radio").innerHTML = `<option value="">Custom power / gain</option>` + radios.map((r) => `<option value="${esc(r.id)}">${esc(r.name)} — ${esc(fmtMHz(r.freq_mhz))}</option>`).join("");
  const rep = radios.find((r) => /repeater/i.test(r.name)); if (rep) $("#sp-radio").value = rep.id;
  $("#sp-custom").hidden = !!$("#sp-radio").value;
  if (!$("#sp-height").value) setMetric($("#sp-height"), 30.48);
  setMetric($("#sp-radius"), readSettings().radius_km);
  $("#sp-class").innerHTML = readClasses().map((c) => `<option value="${c.key}">${esc(c.name)}</option>`).join("");
  $("#sp-class").value = family === "voice" ? "mobile" : "dish";
  $("#sp-mode").innerHTML = readModes().map((m) => `<option value="${m.key}">${esc(m.name)}</option>`).join("");
  $("#sp-results").innerHTML = "";
  spGoLabel(false);
  $("#spot-dialog").hidden = false;
}
$("#sp-radio").onchange = () => ($("#sp-custom").hidden = !!$("#sp-radio").value);
$("#sp-cancel").onclick = () => ($("#spot-dialog").hidden = true);
$("#sp-clear").onclick = () => { clearSpots(); status("Best spot cleared", "", 1500); };
$("#spot-form").onsubmit = async (e) => {
  e.preventDefault();
  const r = radios.find((x) => x.id === $("#sp-radio").value);
  const st = readSettings();
  const station = r ? { power_w: r.power_w, gain_dbi: r.gain_dbi, loss_db: r.loss_db, freq_mhz: r.freq_mhz }
    : { power_w: num($("#sp-power").value, 50), gain_dbi: num($("#sp-gain").value, 0), loss_db: 0 };
  station.height_m = inMetric($("#sp-height")) ?? 30.48;
  const cls = readClasses().find((c) => c.key === $("#sp-class").value), mode = readModes().find((m) => m.key === $("#sp-mode").value);
  $("#sp-go").disabled = true; $("#sp-results").innerHTML = `<p class="hint">Searching the hilltops…</p>`;
  const spR = inMetric($("#sp-radius")) ?? st.radius_km;
  busy("Ranking hilltops in the area…", `spot:${Math.round(spR)}`);
  try {
    const res = await api("POST", "/api/bestspot", { bounds: areaBounds, station, cls, mode, model: st.model, rx: st.rx, radius_km: spR });
    busyDone(); status("");
    showSpots(res, station); spGoLabel(true);
  } catch (err) { busyDone(false); status(""); $("#sp-results").innerHTML = `<p class="bad">${esc(err.message)}</p>`; }
  finally { $("#sp-go").disabled = false; }
};
function showSpots(res, station) {
  spotLayer.clearLayers();
  const rows = res.candidates.map((c, i) => {
    const icon = L.divIcon({ className: "", iconSize: [24, 24], iconAnchor: [12, 12], html: `<div class="spot-icon ${i === 0 ? "top" : ""}">${c.rank}</div>` });
    const m = L.marker([c.lat, c.lon], { icon, zIndexOffset: 1000 - i }).addTo(spotLayer);
    m.bindPopup(() => {
      const d = document.createElement("div");
      d.innerHTML = `<b>#${c.rank}</b> · covers ${fmtArea(c.area_km2)} (${Math.round(c.share * 100)}%)<br>Ground ${both(c.ground_m)} ASL<br>${c.lat.toFixed(5)}, ${c.lon.toFixed(5)} · ${maidenhead(c.lat, c.lon)}
        <div class="popup-actions"><button data-a="pin">＋ Pin here</button></div>`;
      d.querySelector('[data-a="pin"]').onclick = () => { m.closePopup(); openEditor({ lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6), name: `Candidate #${c.rank}`, height_m: station.height_m }); };
      return d;
    });
    return `<tr data-i="${i}"><td><b>#${c.rank}</b></td><td>${fmtArea(c.area_km2)}</td><td>${Math.round(c.share * 100)}%</td><td>${c.margin_db >= 0 ? "+" : ""}${c.margin_db} dB</td><td>${fmtLen(c.ground_m)}</td></tr>`;
  });
  $("#sp-results").innerHTML = `<table><thead><tr><th>Rank</th><th>Covers</th><th>Share</th><th title="Average fade margin over the area">Margin</th><th>Ground</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    ${res.saturated ? `<p class="note">Several spots cover nearly everything within the radius, so they're ranked by average signal margin. Increase the radius to separate them better.</p>` : ""}
    <p class="hint">Checked ${res.searched} hilltops (the highest ground in each of ${res.blocks[0]} × ${res.blocks[1]} blocks about ${fmtDist(res.block_km[0], 1)} × ${fmtDist(res.block_km[1], 1)}) in ${res.elapsed_s} s, at coarse resolution. Numbered markers are on the map: click one to pin it, then run a full study there.</p>`;
  $("#sp-results").querySelectorAll("tr[data-i]").forEach((tr) => (tr.onclick = () => { const c = res.candidates[+tr.dataset.i]; map.setView([c.lat, c.lon], Math.max(map.getZoom(), 12)); spotLayer.getLayers()[+tr.dataset.i]?.openPopup(); }));
}

// ---------------------------------------------------------------- study type
function applyType(userChange) {
  const t = $("#s-type").value;
  setFamily(t === "data" ? "data" : "voice", true);
  document.querySelectorAll("#tab-study [data-for], #tab-settings [data-for]").forEach((el) => (el.hidden = !el.dataset.for.split(" ").includes(t)));
  document.querySelectorAll("#modes-body [data-m]").forEach((tr) => (tr.hidden = t === "aprs" && !APRS_MODES.includes(tr.dataset.m)));
  if (userChange && t === "aprs" && !(num($("#m-freq").value, 0) >= 144 && num($("#m-freq").value, 0) <= 450)) {
    $("#m-freq").value = mhz4(144.39); mBandSync(); bandInfo(true); envHint(); coordHint();
  }
  if (userChange && t === "data" && num($("#m-freq").value, 0) < 900) {
    $("#m-freq").value = mhz4(2437); mBandSync(); bandInfo(true); envHint(); coordHint();
  }
}
$("#s-type").addEventListener("change", () => { applyType(true); staleCheck(); });

// ---------------------------------------------------------------- wide-area studies
// Radius: one control. Auto (default) sizes the study to the coverage; otherwise a slider in
// 5 mi / 5 km steps. After an auto run the slider shows the radius that was used.
const RADIUS_PICKS = () => (imp() ? [25, 50, 75, 100, 150].map((m) => [m, m / MI, `${m}`]) : [40, 80, 120, 160, 240].map((k) => [k, k, `${k}`]));
const RADIUS_RANGE = () => (imp() ? { min: 5, max: 150 } : { min: 5, max: 250 });
function radiusPicks() {
  const r = $("#s-radius-range"), rg = RADIUS_RANGE();
  // a picked cell size caps the radius at what this server can compute at that size, so the two
  // sliders never promise a study that would come out coarser
  const capR = maxRadiusUser();
  r.min = rg.min; r.max = rg.max; r.step = 5;
  let cur = num($("#s-radius").value);
  if (cur != null && capR && cur > capR) { cur = capR; $("#s-radius").value = capR; }
  if (cur != null) r.value = Math.min(rg.max, Math.max(rg.min, cur));
  $("#s-radius-range").dataset.cap = capR || "";
  const pos = (v) => ((v - rg.min) / (rg.max - rg.min)) * 100;
  $("#s-radius-ticks").innerHTML = RADIUS_PICKS().map(([v]) => `<span style="left:${pos(v)}%">${v}</span>`).join("");
  $("#s-radius-auto").classList.toggle("on", autoRadius);
  $(".radius").classList.toggle("auto", autoRadius);
  const u = imp() ? "mi" : "km";
  setTimeout(resNote);
  $("#s-radius-val").textContent = autoRadius
    ? (study?.auto_radius ? `auto · last ${fmtDist(study.radius_km, 0)}` : "auto")
    : `${r.value} ${u}`;
}
// Resolution: same pattern as the radius. Auto picks the cell size from the radius (and the
// server's cell limit); the slider has five fixed cell sizes.
const RES_STOPS = [30.48, 60.96, 152.4, 304.8, 402.336];
const resLabel = (m) => (m > 400 ? (imp() ? "¼ mi" : "400 m") : imp() ? `${Math.round((m * FT) / 5) * 5} ft` : `${Math.round(m)} m`);
// The server caps cells per study (PROPMAP_MAX_CELLS; 300,000 on the Raspberry Pi), so the finest
// cell size depends on the radius: about the study's width / sqrt(cap). Say so before the run.
let maxCells = 0, autoCells = 0, secPerMcell = 0;
api("GET", "/api/version").then((v) => {
  maxCells = v.max_cells || 0; autoCells = v.auto_cells || maxCells; secPerMcell = v.sec_per_mcell || 0;
  radiusPicks(); resPicks();
}).catch(() => {});
// Largest radius (in the user's units, a multiple of 5) the picked cell size allows; null = no cap.
function maxRadiusUser() {
  const want = num($("#s-res").value);
  if (!maxCells || want == null) return null;
  const km = radiusForRes(want), u = imp() ? km * MI : km;
  return Math.max(5, Math.floor(u / 5) * 5);
}
// How long a study should take on this server: its measured seconds per million cells per site,
// times the cells the radius and cell size make, times the sites (plus the reach probe for auto radius).
function studyEstimate(nsites) {
  if (!secPerMcell) return null;
  const want = num($("#s-res").value);
  const km = autoRadius ? (want != null ? radiusForRes(want) : null) : radiusKm();
  let cells;
  if (want == null) cells = autoCells;
  else cells = Math.min(maxCells, km ? ((2 * km * 1000) / want) ** 2 : maxCells);
  return 2 + secPerMcell * (cells / 1e6) * Math.max(1, nsites) + (autoRadius ? 4 : 0);
}
const radiusKm = () => { const r = num($("#s-radius").value); return r == null ? null : (imp() ? r / MI : r); };
const finestRes = (km) => (maxCells && km ? (2 * km * 1000) / Math.sqrt(maxCells) : 0);
const radiusForRes = (m) => (maxCells ? (m * Math.sqrt(maxCells)) / 2000 : 0);
function resNote() {
  const el = $("#s-res-note"); if (!el) return;
  const want = num($("#s-res").value);
  const n = Math.max(1, sites.filter(isTx).length), est = studyEstimate(n);
  const time = est ? ` About ${mmss(est)} to compute${n > 1 ? ` (${n} sites)` : ""}.` : "";
  if (!maxCells) { el.textContent = time.trim(); return; }
  if (want == null) { el.textContent = `Auto: about ${Math.round(Math.sqrt(autoCells))} × ${Math.round(Math.sqrt(autoCells))} cells, whatever the radius.${time}`; return; }
  const cap = maxRadiusUser(), u = imp() ? "mi" : "km";
  el.textContent = `${resLabel(want)} cells: radius up to ${cap} ${u} on this server (${maxCells.toLocaleString()} cells a study)${autoRadius ? "; the automatic radius stops there" : ""}.${time}`;
}
function resPicks() {
  const v = num($("#s-res").value), auto = v == null;
  const i = auto ? 2 : RES_STOPS.reduce((b, x, k) => (Math.abs(x - v) < Math.abs(RES_STOPS[b] - v) ? k : b), 0);
  $("#s-res-range").value = i;
  $("#s-res-ticks").innerHTML = RES_STOPS.map((m, k) => `<span style="left:${(k / 4) * 100}%">${resLabel(m)}</span>`).join("");
  $("#s-res-auto").classList.toggle("on", auto);
  $("#res-field").classList.toggle("auto", auto);
  $("#s-res-val").textContent = auto ? (study ? `auto · last ${fmtLen(study.resolution_m)}` : "auto") : resLabel(RES_STOPS[i]);
  resNote();
}
$("#s-res-auto").onclick = () => { $("#s-res").value = num($("#s-res").value) == null ? RES_STOPS[+$("#s-res-range").value] : ""; resPicks(); staleCheck(); };
$("#s-res-range").addEventListener("input", (e) => { $("#s-res").value = RES_STOPS[+e.target.value]; resPicks(); staleCheck(); });
$("#s-radius-auto").onclick = () => { autoRadius = !autoRadius; radiusPicks(); staleCheck(); };
$("#s-radius-range").addEventListener("input", (e) => {
  const cap = maxRadiusUser();
  if (cap && +e.target.value > cap) e.target.value = cap;   // past what the picked cell size allows
  autoRadius = false; $("#s-radius").value = e.target.value; radiusPicks(); staleCheck();
});

// Distance bands: 25 mi (imperial) or 40 km, or quarters of the radius for small studies.
function distBands() {
  const step = imp() ? 25 / MI : 40;
  const r = study.radius_km;
  const n = r >= step * 1.5 ? Math.ceil(r / step - 0.05) : 4;
  const w = r >= step * 1.5 ? step : r / 4;
  return Array.from({ length: n }, (_, i) => [i * w, Math.min((i + 1) * w, r)]);
}
function bandShare(x, lo, hi) {
  const rg = x.rings; if (!rg) return null;
  let t = 0, h = 0;
  rg.tot.forEach((v, i) => { const c = (i + 0.5) * rg.bw_km; if (c >= lo && c < hi) { t += v; h += rg.hit[i]; } });
  return t ? h / t : null;
}
const shareBg = (p) => (p == null ? "#f4f6f9" : p >= 0.8 ? "#d7f5df" : p >= 0.5 ? "#fff1c2" : p >= 0.2 ? "#ffe0cc" : "#fde0e0");
function renderByDist() {
  const el = $("#by-dist");
  if (!study?.matrix?.[0]?.rings) { el.innerHTML = ""; return; }
  const x = ringCell(); if (!x) { el.innerHTML = ""; return; }
  const c = study.classes.find((k) => k.key === x.class);
  const bands = distBands();
  const head = bands.map(([a, b]) => `<th>${a < 0.01 ? "0" : fmtDist(a, 0).replace(/ \S+$/, "")}–${fmtDist(b, 0)}</th>`).join("");
  el.innerHTML = `<table class="bydist"><thead><tr><th>${esc(c.name)}</th>${head}</tr></thead><tbody>
    ${study.modes.map((m) => { const cx = cellOf(c.key, m.key); return `<tr><td>${esc(m.name)}</td>${bands.map(([a, b]) => {
      const p = bandShare(cx, a, b); return `<td style="background:${shareBg(p)}">${p == null ? "—" : Math.round(p * 100) + "%"}</td>`; }).join("")}</tr>`; }).join("")}
    </tbody></table><p class="hint" style="margin:4px 0 0">Share of locations that work in each distance band (${esc(c.name.toLowerCase())}; click a matrix cell to switch station type).</p>`;
}
function renderEdge() {
  const el = $("#edge-note");
  const atEdge = !!study?.matrix?.length && ringCells().some((x) => edge(x.usable_km));
  el.innerHTML = atEdge
    ? `<div class="note">Usable coverage reaches the edge of this ${fmtDist(study.radius_km, 0)} study, so the real range is farther.
        <button class="small" id="btn-widen">Re-run with Auto radius</button></div>` : "";
  if (atEdge) $("#btn-widen").onclick = () => { autoRadius = true; radiusPicks(); runCoverage(); };
}
function renderCoord() {
  const el = $("#coord-sum"), c = study?.coord;
  if (!c) { el.innerHTML = ""; return; }
  el.innerHTML = `<h3>Coordination contours</h3><table class="bydist"><thead><tr><th>Contour</th><th>Level</th><th>Area</th><th>Typical</th><th>Farthest</th></tr></thead><tbody>
    ${c.contours.map((k) => `<tr><td>${esc(k.label)}</td><td>${k.dbu} dBµV/m<br><span class="meta">${k.dbm_0dbi} dBm</span></td><td>${fmtArea(k.area_km2)}</td>
      <td>${fmtDist(k.typical_km, 0)}</td><td>${k.edge ? `${fmtDist(study.radius_km, 0)}+` : fmtDist(k.far_km, 0)}</td></tr>`).join("")}</tbody></table>
    <p class="hint" style="margin:4px 0 0">Receive antenna 0 dBi at ${fmtLen(c.height_m)}. Typical = median distance of the area inside the contour; farthest = 98th percentile.
    ${c.contours.some((k) => k.edge) ? "<b>The interference contour reaches the study edge: re-run with a larger radius for coordination.</b>" : ""}
    <a href="#" id="coord-show">Show on map</a></p>`;
  $("#coord-show").onclick = (e) => { e.preventDefault(); $("#d-mode").value = "coord"; showOverlay(); };
}

// ---------------------------------------------------------------- boot
(async () => {
  unitLabels();
  $("#m-clutter").value = "suburban"; $("#m-noise").value = "rural";
  setMetric($("#s-radius"), 40.234); setMetric($("#r-height"), 1.524); applyClasses(null); applyModes(null);
  if (location.hash.length > 1) showTab(location.hash.slice(1));
  try { applySettings(await api("GET", "/api/settings")); } catch {}
  thrHint(); mBandSync(); bandInfo(false); envHint();
  if (inMetric($("#c-h")) == null) setMetric($("#c-h"), 9.144);
  coordHint(); radiusPicks(); applyType(false); staleCheck();
  await loadAll(true);
})();
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (!$("#editor").hidden) $("#editor").hidden = true; else if (tool) setTool(null); } });

// ---------------------------------------------------------------- account: menu, password, users
let meUser = null;
const modalOpen = (id) => { $(id).hidden = false; $(id).querySelector("input:not([hidden])")?.focus(); };
document.querySelectorAll(".modal [data-close]").forEach((b) => (b.onclick = () => (b.closest(".modal").hidden = true)));
document.querySelectorAll("#save-dialog, #pw-dialog, #users-dialog").forEach((m) =>
  m.addEventListener("mousedown", (e) => { if (e.target === m) m.hidden = true; }));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll("#save-dialog, #pw-dialog, #users-dialog").forEach((m) => (m.hidden = true)); });

api("GET", "/api/me").then((u) => {
  meUser = u;
  $("#user-name").textContent = u.username;
  $("#menu-users").hidden = !u.admin;
  $("#pw-user").value = u.username;
}).catch(() => {});
$("#btn-user").onclick = (e) => {
  e.stopPropagation();
  const pop = $("#user-pop"); pop.hidden = !pop.hidden;
  $("#btn-user").setAttribute("aria-expanded", String(!pop.hidden));
};
document.addEventListener("click", (e) => { if (!e.target.closest(".user-menu")) $("#user-pop").hidden = true; });
$("#user-pop").addEventListener("click", async (e) => {
  const a = e.target.dataset.a; if (!a) return;
  $("#user-pop").hidden = true;
  if (a === "logout") { await fetch("/api/logout", { method: "POST" }); location.replace("/"); }
  else if (a === "password") { ["#pw-cur", "#pw-new", "#pw-new2"].forEach((s) => ($(s).value = "")); $("#pw-err").textContent = ""; modalOpen("#pw-dialog"); }
  else if (a === "users") { await loadUsers(); $("#user-edit").hidden = true; modalOpen("#users-dialog"); }
  else if (a === "saved") { showTab("study"); await loadSaved(); $("#saved-box").scrollIntoView({ block: "start" }); }
});
$("#pw-dialog form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("#pw-new").value !== $("#pw-new2").value) { $("#pw-err").textContent = "The new passwords don't match."; return; }
  try {
    await api("PUT", "/api/me/password", { current: $("#pw-cur").value, new: $("#pw-new").value });
    $("#pw-dialog").hidden = true; status("Password changed", "", 3000);
  } catch (err) { $("#pw-err").textContent = err.message; }
});

let usersList = [], editingUser = null;
const when = (t) => (t ? new Date(t * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "never");
async function loadUsers() {
  usersList = await api("GET", "/api/users");
  $("#users-body").innerHTML = usersList.map((u) => `<tr data-id="${esc(u.id)}">
    <td class="${u.disabled ? "off" : ""}">${esc(u.username)}${u.id === meUser?.id ? " <span class='meta'>(you)</span>" : ""}</td>
    <td>${u.admin ? "Admin" : "User"}${u.disabled ? " · disabled" : ""}</td><td>${esc(when(u.last_login))}</td>
    <td><button type="button" class="small" data-a="edit">Edit</button>${u.id === meUser?.id ? "" : ` <button type="button" class="small danger" data-a="del">Delete</button>`}</td></tr>`).join("");
}
function editUser(u) {
  editingUser = u;
  $("#ue-title").textContent = u ? `Edit ${u.username}` : "New user";
  $("#ue-name").value = u?.username || "";
  $("#ue-pw").value = "";
  $("#ue-pw-label").textContent = u ? "New password (blank = keep)" : "Password (at least 8 characters)";
  $("#ue-admin").checked = !!u?.admin; $("#ue-disabled").checked = !!u?.disabled;
  $("#ue-disabled").disabled = u?.id === meUser?.id;
  $("#ue-err").textContent = "";
  $("#user-edit").hidden = false; $("#ue-name").focus();
}
$("#users-add").onclick = () => editUser(null);
$("#ue-cancel").onclick = () => ($("#user-edit").hidden = true);
$("#ue-save").onclick = async () => {
  const body = { username: $("#ue-name").value.trim(), admin: $("#ue-admin").checked, disabled: $("#ue-disabled").checked };
  if ($("#ue-pw").value) body.password = $("#ue-pw").value;
  try {
    if (editingUser) await api("PUT", `/api/users/${editingUser.id}`, body);
    else await api("POST", "/api/users", body);
    $("#user-edit").hidden = true; await loadUsers();
  } catch (err) { $("#ue-err").textContent = err.message; }
};
$("#users-body").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const u = usersList.find((x) => x.id === b.closest("tr").dataset.id);
  if (b.dataset.a === "edit") editUser(u);
  else if (b.dataset.a === "del") {
    // two-step delete in the row itself (no browser dialog): first click arms, second deletes
    if (b.dataset.armed) {
      try { await api("DELETE", `/api/users/${u.id}`); await loadUsers(); } catch (err) { status(err.message, "err", 5000); }
    } else { b.dataset.armed = "1"; b.textContent = `Delete ${u.username} and all their data?`; setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = "Delete"; } }, 5000); }
  }
});

// ---------------------------------------------------------------- saved studies
let savedList = [];
async function loadSaved() {
  try { savedList = await api("GET", "/api/saved"); } catch { savedList = []; }
  const box = $("#saved-box");
  if (!savedList.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<h3>Saved studies</h3><ul class="saved-list">` + savedList.map((d) => `<li data-id="${esc(d.id)}">
    <div class="nm"><b title="${esc(d.name)}">${esc(d.name)}</b><span>${esc([(d.sites || []).join(", "), d.freq_mhz ? mhz4(d.freq_mhz) + " MHz" : "", d.radius_km ? fmtDist(d.radius_km, 0) : "", new Date(d.created * 1000).toLocaleDateString()].filter(Boolean).join(" · "))}</span></div>
    <button type="button" data-a="open" class="primary">Open</button><button type="button" data-a="ren">Rename</button><button type="button" data-a="del" class="danger">Delete</button></li>`).join("") + "</ul>";
}
$("#saved-box").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const li = b.closest("li"), d = savedList.find((x) => x.id === li.dataset.id);
  if (b.dataset.a === "open") {
    busy(`Opening “${d.name}”…`, "open-saved");
    try {
      const next = await api("POST", `/api/saved/${d.id}/open`);
      busyDone();
      showStudy(next, next.site_details || [], { model: { freq_mhz: d.freq_mhz } });
      status(`Opened “${d.name}”`, "", 4000);
    } catch (err) { busyDone(false); status(err.message, "err", 6000); }
  } else if (b.dataset.a === "ren") {
    const nm = li.querySelector(".nm b");
    nm.innerHTML = `<input value="${esc(d.name)}" maxlength="80" style="width:100%">`;
    const inp = nm.querySelector("input"); inp.focus(); inp.select();
    const done = async (ok) => { if (ok && inp.value.trim()) await api("PUT", `/api/saved/${d.id}`, { name: inp.value.trim() }).catch(() => {}); loadSaved(); };
    inp.onkeydown = (k) => { if (k.key === "Enter") done(true); if (k.key === "Escape") done(false); };
    inp.onblur = () => done(true);
  } else if (b.dataset.a === "del") {
    if (b.dataset.armed) { await api("DELETE", `/api/saved/${d.id}`).catch(() => {}); loadSaved(); }
    else { b.dataset.armed = "1"; b.textContent = "Delete for good?"; setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = "Delete"; } }, 5000); }
  }
});
$("#btn-save-study").onclick = () => {
  if (!study) return;
  const names = (studySites || []).map((s) => s.name).join(", ");
  $("#save-name").value = `${names}${studySites?.[0]?.freq_mhz ? " · " + mhz4(studySites[0].freq_mhz) + " MHz" : ""}`.slice(0, 80);
  modalOpen("#save-dialog"); $("#save-name").select();
};
$("#save-dialog form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("POST", "/api/saved", { study_id: study.id, name: $("#save-name").value.trim() });
    $("#save-dialog").hidden = true; status("Study saved: find it under Study → Saved studies", "", 4000); loadSaved();
  } catch (err) { status(err.message, "err", 6000); }
});
loadSaved();
