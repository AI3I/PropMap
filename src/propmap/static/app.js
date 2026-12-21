"use strict";
// PropMap frontend: Leaflet map, saved sites, coverage overlay, path profiles.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = null) => (v === "" || v == null || isNaN(+v) ? d : +v);
// ---- units: everything is stored/sent in metric; converted only at the UI edge
const FT = 3.28084, MI = 0.621371, MI2 = 0.386102;
let units = localStorage.getItem("propmap.units") || "imperial";
const imp = () => units === "imperial";
const trim = (v, d) => String(+(+v).toFixed(d));
const fmtLen = (m, d = 0) => (m == null ? "—" : imp() ? `${trim(m * FT, d)} ft` : `${trim(m, d)} m`);
const fmtDist = (km, d = 2) => (km == null ? "—" : imp() ? `${trim(km * MI, d)} mi` : `${trim(km, d)} km`);
const fmtArea = (km2) => (imp() ? `${(+(km2 * MI2).toFixed(1)).toLocaleString()} mi²` : `${(+km2.toFixed(1)).toLocaleString()} km²`);
const both = (m) => (imp() ? `${trim(m * FT, 0)} ft (${trim(m, 0)} m)` : `${trim(m, 0)} m (${trim(m * FT, 0)} ft)`);
function inMetric(el) {               // displayed input value -> metres / km
  const v = num(el.value); if (v == null) return null;
  return el.dataset.u === "len" ? (imp() ? v / FT : v) : (imp() ? v / MI : v);
}
function setMetric(el, v) {           // metres / km -> displayed input value
  if (v == null || v === "") { el.value = ""; return; }
  const d = el.dataset.u === "len" ? (imp() ? v * FT : v) : (imp() ? v * MI : v);
  el.value = trim(d, el.dataset.u === "len" ? 1 : 2);
}
function unitLabels() {
  document.querySelectorAll(".u-len").forEach((e) => (e.textContent = imp() ? "ft" : "m"));
  document.querySelectorAll(".u-dist").forEach((e) => (e.textContent = imp() ? "mi" : "km"));
  document.querySelectorAll("#s-res option[value]").forEach((o) => { if (o.value) o.textContent = +o.value > 400 ? (imp() ? "¼ mi" : "400 m") : imp() ? `${Math.round((+o.value * FT) / 5) * 5} ft` : `${Math.round(+o.value)} m`; });
  document.querySelectorAll("#units button").forEach((b) => b.classList.toggle("on", b.dataset.u === units));
}
function setUnits(u) {
  if (u === units) return;
  const vals = [...document.querySelectorAll("input[data-u]")].map((el) => [el, inMetric(el)]);
  units = u; localStorage.setItem("propmap.units", u);
  vals.forEach(([el, v]) => setMetric(el, v));
  unitLabels(); renderSites(); renderRadios();
  if (study) renderSummary();
  if (pf.data && !$("#drawer").hidden) { drawProfile(); profileStats(); }
}
document.querySelectorAll("#units button").forEach((b) => (b.onclick = () => setUnits(b.dataset.u)));

const PALETTE = ["#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#42d4f4", "#f032e6", "#9a6324", "#469990", "#808000"];

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) {
    let msg = r.statusText;
    try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(msg);
  }
  return r.json();
}

let statusTimer;
function status(msg, kind = "", ms = 0) {
  const el = $("#status");
  el.textContent = msg; el.className = kind; el.style.display = msg ? "block" : "none";
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (el.style.display = "none"), ms);
}

// ---------------------------------------------------------------- map
const map = L.map("map", { zoomControl: true, preferCanvas: true }).setView([39.5, -98], 4);
const bases = {
  "Topographic": L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)" }),
  "Streets": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }),
  "Satellite": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" }),
};
bases.Topographic.addTo(map);
L.control.layers(bases, null, { position: "topright" }).addTo(map);
L.control.scale({ imperial: true }).addTo(map);
map.attributionControl.addAttribution("Terrain: AWS Terrain Tiles (USGS 3DEP, SRTM, GMTED) · Model: NTIA ITM");

let sites = [];
let markers = {};
let study = null;
let overlay = null;
let tool = null;            // null | "add" | "profile"
let pf = { a: null, b: null, line: null, pts: [], data: null };

function setTool(t) {
  tool = tool === t ? null : t;
  $("#btn-add").classList.toggle("active", tool === "add");
  $("#btn-profile").classList.toggle("active", tool === "profile");
  $("#map").classList.toggle("picking", !!tool);
  if (tool === "add") status("Click the map to pin a location", "", 0);
  else if (tool === "profile") { clearProfilePoints(); status("Click the first end (click a pin or site to use it)", "", 0); }
  else status("");
}
$("#btn-add").onclick = () => setTool("add");
$("#btn-profile").onclick = () => setTool("profile");

map.on("click", (e) => {
  if (tool === "add") { setTool(null); openEditor({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) }); }
  else if (tool === "profile") profileClick({ lat: e.latlng.lat, lon: e.latlng.lng });
});

// ---------------------------------------------------------------- locations + radios
let radios = [];
const isTx = (s) => s.enabled !== false;
const radioOf = (s) => (s.radio_id && radios.find((r) => r.id === s.radio_id)) || null;
// Location + its radio profile -> the transmitter parameters the server needs.
function effSite(s) {
  const r = radioOf(s);
  return r ? { ...s, power_w: r.power_w, gain_dbi: r.gain_dbi, loss_db: r.loss_db, freq_mhz: r.freq_mhz } : { ...s };
}
const fmtMHz = (f) => (f == null || f === "" ? null : `${String(+(+f).toFixed(4))} MHz`);
const eirpText = (p, g, l) => {
  if (!p) return "";
  const eirp = 10 * Math.log10(p * 1000) + (g || 0) - (l || 0);
  return `EIRP ${eirp.toFixed(1)} dBm = ${(10 ** (eirp / 10) / 1000).toFixed(1)} W  ·  ERP ${(10 ** ((eirp - 2.15) / 10) / 1000).toFixed(1)} W`;
};

async function loadAll(fit = false) {
  [sites, radios] = await Promise.all([api("GET", "/api/sites"), api("GET", "/api/radios")]);
  renderSites(); renderRadios();
  if (fit && sites.length) map.fitBounds(L.latLngBounds(sites.map((s) => [s.lat, s.lon])).pad(0.6), { maxZoom: 11 });
}

function siteMeta(s) {
  const e = effSite(s), r = radioOf(s);
  const bits = [];
  if (r) bits.push(r.name);
  else if (e.power_w) bits.push(`${e.power_w} W`);
  bits.push(fmtLen(s.height_m));
  if (!r && e.freq_mhz) bits.push(fmtMHz(e.freq_mhz));
  if (num(s.bw)) bits.push(`${s.az ?? 0}°/${s.bw}°`);
  return bits.join(" · ");
}

function renderSites() {
  const el = $("#site-list");
  if (!sites.length) { el.innerHTML = `<div class="empty">No locations yet.<br>Use <b>＋ Pin</b> and click the map, or import a CSV.</div>`; }
  else {
    const groups = {};
    sites.forEach((s) => (groups[s.group || "Ungrouped"] ||= []).push(s));
    el.innerHTML = Object.entries(groups).map(([g, list]) => `
      <div class="group-h"><input type="checkbox" title="Transmit from every location in this group" data-group="${esc(g)}" ${list.every(isTx) ? "checked" : ""}> ${esc(g)}</div>
      ${list.map((s) => `
        <div class="site" data-id="${esc(s.id)}">
          <input type="checkbox" title="Transmit from here in coverage studies" data-en="${esc(s.id)}" ${isTx(s) ? "checked" : ""}>
          <span class="dot" style="background:${esc(s.color || "#e6194b")};${isTx(s) ? "" : "border-radius:50% 50% 50% 0;transform:rotate(-45deg)"}"></span>
          <div class="grow"><div class="nm">${esc(s.name)}</div><div class="meta">${esc(siteMeta(s))}</div></div>
        </div>`).join("")}`).join("");
  }
  $("#group-names").innerHTML = [...new Set(sites.map((s) => s.group).filter(Boolean))].map((g) => `<option value="${esc(g)}">`).join("");
  el.querySelectorAll("[data-en]").forEach((cb) => {
    cb.onclick = (e) => e.stopPropagation();
    cb.onchange = async () => { const s = sites.find((x) => x.id === cb.dataset.en); s.enabled = cb.checked; await api("PUT", "/api/sites", s); renderSites(); };
  });
  el.querySelectorAll("[data-group]").forEach((cb) => {
    cb.onchange = async () => {
      const g = cb.dataset.group;
      await Promise.all(sites.filter((s) => (s.group || "Ungrouped") === g).map((s) => { s.enabled = cb.checked; return api("PUT", "/api/sites", s); }));
      renderSites();
    };
  });
  el.querySelectorAll(".site").forEach((row) => {
    row.onclick = () => { const s = sites.find((x) => x.id === row.dataset.id); map.panTo([s.lat, s.lon]); markers[s.id]?.openPopup(); };
    row.ondblclick = () => openEditor(sites.find((x) => x.id === row.dataset.id));
  });
  drawMarkers();
}

function markerIcon(s) {
  const c = esc(s.color || "#e6194b");
  if (isTx(s)) return L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9],
    html: `<div style="width:18px;height:18px;border-radius:50%;background:${c};border:3px solid #fff;box-shadow:0 0 0 1px #0006,0 2px 6px #0005"></div>` });
  return L.divIcon({ className: "", iconSize: [22, 30], iconAnchor: [11, 29],
    html: `<svg width="22" height="30" viewBox="0 0 22 30"><path d="M11 29C11 29 2 17.5 2 11a9 9 0 0 1 18 0c0 6.5-9 18-9 18z" fill="${c}" stroke="#fff" stroke-width="2"/><circle cx="11" cy="11" r="3.4" fill="#fff"/></svg>` });
}

function drawMarkers() {
  Object.values(markers).forEach((m) => m.remove());
  markers = {};
  for (const s of sites) {
    const m = L.marker([s.lat, s.lon], { icon: markerIcon(s), draggable: true, title: s.name, zIndexOffset: isTx(s) ? 500 : 0 }).addTo(map);
    m.bindTooltip(s.name, { direction: "top", offset: [0, isTx(s) ? -10 : -28] });
    m.bindPopup(() => {
      const d = document.createElement("div");
      d.innerHTML = `<b>${esc(s.name)}</b>${s.notes ? `<br><i>${esc(s.notes)}</i>` : ""}<br><span class="meta">${esc(siteMeta(s))}</span><br>${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}
        <div class="popup-actions"><button class="small" data-a="edit">Edit</button><button class="small" data-a="pf">Profile from here</button></div>`;
      d.querySelector('[data-a="edit"]').onclick = () => { m.closePopup(); openEditor(s); };
      d.querySelector('[data-a="pf"]').onclick = () => { m.closePopup(); setTool("profile"); profileClick({ lat: s.lat, lon: s.lon }, s); };
      return d;
    }, { offset: [0, isTx(s) ? 0 : -22] });
    m.on("click", () => { if (tool === "profile") { m.closePopup(); profileClick({ lat: s.lat, lon: s.lon }, s); } });
    m.on("dragend", async () => {
      const ll = m.getLatLng(); s.lat = +ll.lat.toFixed(6); s.lon = +ll.lng.toFixed(6);
      await api("PUT", "/api/sites", s); renderSites();
    });
    markers[s.id] = m;
  }
}

function renderRadios() {
  const el = $("#radio-list");
  el.innerHTML = radios.length ? radios.map((r) => `
    <div class="radio" data-id="${esc(r.id)}"><div class="grow"><div class="nm">${esc(r.name)}</div>
      <div class="meta">${esc(fmtMHz(r.freq_mhz))} · ${esc(r.power_w)} W · ${esc(r.gain_dbi ?? 0)} dBi · ${esc(r.loss_db ?? 0)} dB loss</div></div></div>`).join("")
    : `<div class="empty">No radio profiles.</div>`;
  el.querySelectorAll(".radio").forEach((row) => (row.onclick = () => openRadioEditor(radios.find((r) => r.id === row.dataset.id))));
}

// ---------------------------------------------------------------- location editor
const form = $("#site-form");
let editing = null;
const edBandSync = bindBandPicker($("#ed-band"), form.elements.freq_mhz, { allowBlank: true });
function fillRadioSelect(sel) {
  sel.innerHTML = `<option value="">Custom (enter below)</option>` + radios.map((r) => `<option value="${esc(r.id)}">${esc(r.name)} — ${esc(fmtMHz(r.freq_mhz))}, ${esc(r.power_w)} W</option>`).join("");
}
function openEditor(s) {
  editing = s;
  const isNew = !s.id;
  $("#ed-title").textContent = isNew ? "New location" : `Edit ${s.name}`;
  $("#ed-delete").style.visibility = isNew ? "hidden" : "visible";
  fillRadioSelect(form.elements.radio_id);
  const d = { name: "", group: "", color: PALETTE[sites.length % PALETTE.length], height_m: 30.48, power_w: 50, gain_dbi: 6, loss_db: 2,
    radio_id: "", enabled: isNew ? !sites.some(isTx) : true, ...s };
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") el.checked = d[el.name] !== false;
    else if (el.dataset.u) setMetric(el, d[el.name]);
    else el.value = d[el.name] ?? "";
  }
  if (form.elements.radio_id.value !== (d.radio_id || "")) form.elements.radio_id.value = "";
  edBandSync(); updateEditorInfo();
  $("#editor").hidden = false;
  fetchGround();
  form.elements.name.focus();
}
async function fetchGround() {
  const lat = num(form.elements.lat.value), lon = num(form.elements.lon.value);
  $("#ed-ground").textContent = "…";
  if (lat == null || lon == null) return;
  try { const r = await api("GET", `/api/elevation?lat=${lat}&lon=${lon}`); $("#ed-ground").textContent = `${both(r.elevation_m)} ASL`; }
  catch { $("#ed-ground").textContent = "unavailable"; }
}
function updateEditorInfo() {
  const r = radios.find((x) => x.id === form.elements.radio_id.value);
  $("#ed-custom").hidden = !!r;
  $("#ed-radio-info").textContent = r ? `${fmtMHz(r.freq_mhz)} · ${r.power_w} W · ${r.gain_dbi ?? 0} dBi · ${r.loss_db ?? 0} dB feedline (edit the profile under Radio profiles)` : "";
  $("#ed-erp").textContent = r ? eirpText(r.power_w, r.gain_dbi, r.loss_db)
    : eirpText(num(form.elements.power_w.value, 0), num(form.elements.gain_dbi.value, 0), num(form.elements.loss_db.value, 0));
}
form.addEventListener("input", (e) => { if (["power_w", "gain_dbi", "loss_db"].includes(e.target.name)) updateEditorInfo(); });
form.elements.radio_id.addEventListener("change", updateEditorInfo);
form.elements.lat.addEventListener("change", fetchGround);
form.elements.lon.addEventListener("change", fetchGround);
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
  for (const el of form.elements) {
    if (!el.name) continue;
    doc[el.name] = el.type === "checkbox" ? el.checked : el.dataset.u ? inMetric(el) : el.type === "number" ? num(el.value) : el.value.trim();
  }
  try { await api("PUT", "/api/sites", doc); $("#editor").hidden = true; await loadAll(); }
  catch (err) { status(err.message, "err", 5000); }
};

// ---------------------------------------------------------------- radio profile editor
const rform = $("#radio-form");
let editingRadio = null;
const rdBandSync = bindBandPicker($("#rd-band"), rform.elements.freq_mhz);
function openRadioEditor(r) {
  editingRadio = r || {};
  $("#rd-title").textContent = r ? `Edit ${r.name}` : "New radio profile";
  $("#rd-delete").style.visibility = r ? "visible" : "hidden";
  const d = { name: "", freq_mhz: num($("#m-freq").value, 146.52), power_w: 50, gain_dbi: 0, loss_db: 0, ...editingRadio };
  for (const el of rform.elements) if (el.name) el.value = d[el.name] ?? "";
  rdBandSync(); radioInfo();
  $("#radio-editor").hidden = false; rform.elements.name.focus();
}
const radioInfo = () => ($("#rd-erp").textContent = eirpText(num(rform.elements.power_w.value, 0), num(rform.elements.gain_dbi.value, 0), num(rform.elements.loss_db.value, 0)));
rform.addEventListener("input", radioInfo);
$("#btn-add-radio").onclick = () => openRadioEditor(null);
$("#rd-cancel").onclick = () => ($("#radio-editor").hidden = true);
$("#radio-editor").addEventListener("mousedown", (e) => { if (e.target.id === "radio-editor") $("#radio-editor").hidden = true; });
$("#rd-delete").onclick = async () => {
  if (!editingRadio?.id) return;
  const users = sites.filter((s) => s.radio_id === editingRadio.id);
  // Locations that used it keep working: copy the profile's values onto them first.
  for (const s of users) await api("PUT", "/api/sites", { ...effSite(s), radio_id: "" });
  await api("DELETE", `/api/radios/${encodeURIComponent(editingRadio.id)}`);
  $("#radio-editor").hidden = true; await loadAll();
  if (users.length) status(`Deleted; ${users.length} location(s) now use those values as custom settings`, "", 4000);
};
rform.onsubmit = async (e) => {
  e.preventDefault();
  const doc = { ...editingRadio };
  for (const el of rform.elements) if (el.name) doc[el.name] = el.type === "number" ? num(el.value) : el.value.trim();
  if (!(doc.freq_mhz >= 20 && doc.freq_mhz <= 20000)) { status("Frequency must be 20 MHz – 20 GHz (Longley-Rice range)", "err", 5000); return; }
  try { await api("PUT", "/api/radios", doc); $("#radio-editor").hidden = true; await loadAll(); }
  catch (err) { status(err.message, "err", 5000); }
};

// ---------------------------------------------------------------- import / export
function download(name, text, type) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvCell = (v) => { v = v == null ? "" : String(v); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

$("#btn-export-csv").onclick = () => {
  const lenCol = imp() ? "height_ft" : "height_m", radCol = imp() ? "radius_mi" : "radius_km";
  const cols = ["name", "group", "lat", "lon", lenCol, "transmit", "radio", "power_w", "freq_mhz", "gain_dbi", "loss_db",
    "azimuth", "beamwidth", "front_back_db", radCol, "color", "notes"];
  const r1 = (v, k) => (v == null || v === "" ? "" : +(+v * k).toFixed(2));
  const rows = sites.map((s) => {
    const e = effSite(s);
    return [s.name, s.group, s.lat, s.lon, r1(s.height_m, imp() ? FT : 1), isTx(s) ? "yes" : "no", radioOf(s)?.name ?? "",
      e.power_w, e.freq_mhz, e.gain_dbi, e.loss_db, s.az, s.bw, s.fb, r1(s.radius_km, imp() ? MI : 1), s.color, s.notes];
  });
  download("propmap-locations.csv", [cols, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n", "text/csv");
};
$("#btn-export-json").onclick = () =>
  download("propmap-backup.json", JSON.stringify({ format: "propmap/1", sites, radios, settings: readSettings() }, null, 2), "application/json");

function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const COL_ALIASES = {
  name: ["name", "site", "location", "label", "callsign", "call"], group: ["group", "category", "folder"],
  lat: ["lat", "latitude"], lon: ["lon", "lng", "long", "longitude"],
  height_ft: ["height_ft", "antenna_height_ft", "agl_ft", "height_agl_ft"], height_m: ["height_m", "antenna_height_m", "agl_m", "height_agl_m"],
  height: ["height", "antenna_height", "agl"],
  transmit: ["transmit", "tx", "enabled", "active"], radio: ["radio", "radio_profile", "profile"],
  power_w: ["power_w", "power", "watts", "tx_power", "tx_power_w"], freq_mhz: ["freq_mhz", "freq", "frequency", "mhz", "frequency_mhz"],
  gain_dbi: ["gain_dbi", "gain", "antenna_gain", "antenna_gain_dbi"], loss_db: ["loss_db", "loss", "feedline_loss", "cable_loss", "feedline_loss_db"],
  az: ["azimuth", "az", "bearing"], bw: ["beamwidth", "bw", "beam_width"], fb: ["front_back_db", "fb", "front_back", "f_b"],
  radius_mi: ["radius_mi"], radius_km: ["radius_km"], color: ["color", "colour"], notes: ["notes", "note", "comment", "description"],
};
const normKey = (k) => k.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

async function importCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error("no data rows");
  const head = rows[0].map(normKey), idx = {};
  for (const [field, names] of Object.entries(COL_ALIASES)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) idx[field] = i; }
  if (idx.name == null || idx.lat == null || idx.lon == null) throw new Error("CSV needs name, lat and lon columns");
  const truthy = (v) => /^(1|y|yes|true|x|on|tx)$/i.test(v.trim());
  let added = 0, updated = 0; const skipped = [];
  for (let n = 1; n < rows.length; n++) {
    const r = rows[n], get = (f) => (idx[f] == null ? "" : (r[idx[f]] ?? "").trim()), g = (f) => num(get(f));
    const name = get("name"), lat = g("lat"), lon = g("lon");
    if (!name || lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { skipped.push(n + 1); continue; }
    const old = sites.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const doc = { ...(old || {}), name, lat, lon };
    if (idx.group != null) doc.group = get("group");
    const h = g("height_ft") != null ? g("height_ft") / FT : g("height_m") != null ? g("height_m") : g("height") != null ? (imp() ? g("height") / FT : g("height")) : null;
    if (h != null) doc.height_m = +h.toFixed(2); else if (doc.height_m == null) doc.height_m = 10;
    const rad = g("radius_mi") != null ? g("radius_mi") / MI : g("radius_km");
    if (rad != null) doc.radius_km = rad;
    const radio = get("radio") && radios.find((x) => x.name.toLowerCase() === get("radio").toLowerCase());
    if (radio) doc.radio_id = radio.id;
    else if (idx.radio != null || g("power_w") != null || g("freq_mhz") != null) doc.radio_id = "";
    for (const f of ["power_w", "freq_mhz", "gain_dbi", "loss_db", "az", "bw", "fb"]) if (idx[f] != null) doc[f] = g(f);
    for (const f of ["color", "notes"]) if (idx[f] != null && get(f)) doc[f] = get(f);
    if (idx.transmit != null) doc.enabled = truthy(get("transmit"));
    else if (!old) doc.enabled = !!(radio || g("power_w"));
    if (!doc.color) doc.color = PALETTE[(sites.length + added) % PALETTE.length];
    await api("PUT", "/api/sites", doc);
    old ? updated++ : added++;
  }
  return `Imported ${added} new, updated ${updated}` + (skipped.length ? `; skipped row(s) ${skipped.slice(0, 8).join(", ")}${skipped.length > 8 ? "…" : ""} (need name, lat, lon)` : "");
}

async function importJSON(text) {
  const j = JSON.parse(text);
  const list = Array.isArray(j) ? j : j.sites || [];
  for (const r of j.radios || []) await api("PUT", "/api/radios", r);
  for (const s of list) await api("PUT", "/api/sites", s);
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
function readSettings() {
  const [eps, sig] = $("#m-ground").value.split(",").map(Number);
  return {
    model: { freq_mhz: num($("#m-freq").value, 146), climate: +$("#m-climate").value, n0: num($("#m-n0").value, 301), pol: +$("#m-pol").value,
      epsilon: eps, sigma: sig, mdvar: +$("#m-mdvar").value, time: num($("#m-time").value, 50), location: num($("#m-loc").value, 50),
      situation: num($("#m-sit").value, 50) },
    rx: { height_m: inMetric($("#r-height")) ?? 1.524, gain_dbi: num($("#r-gain").value, 0), loss_db: num($("#r-loss").value, 0),
      threshold_dbm: num($("#r-thr").value, -110) },
    radius_km: inMetric($("#s-radius")) ?? 40.234,
    resolution_m: num($("#s-res").value),
    ground: $("#m-ground").value,
  };
}
function applySettings(s) {
  if (!s || !s.model) return;
  const m = s.model, r = s.rx || {};
  $("#m-freq").value = m.freq_mhz; $("#m-climate").value = m.climate; $("#m-n0").value = m.n0; $("#m-pol").value = m.pol;
  $("#m-mdvar").value = m.mdvar; $("#m-time").value = m.time; $("#m-loc").value = m.location; $("#m-sit").value = m.situation;
  if (s.ground) $("#m-ground").value = s.ground;
  setMetric($("#r-height"), r.height_m ?? 1.524); $("#r-gain").value = r.gain_dbi ?? 0; $("#r-loss").value = r.loss_db ?? 0; $("#r-thr").value = r.threshold_dbm ?? -110;
  setMetric($("#s-radius"), s.radius_km ?? 40.234); $("#s-res").value = s.resolution_m ?? "";
  mBandSync();
  thrHint();
}
function thrHint() {
  const d = num($("#r-thr").value, -110);
  const uv = Math.sqrt(10 ** (d / 10) / 1000 * 50) * 1e6;
  $("#thr-hint").textContent = `${d} dBm = ${uv < 1 ? uv.toFixed(2) : uv.toFixed(1)} µV across 50 Ω (S9 = −93 dBm, 6 dB per S-unit)`;
}
$("#r-thr").addEventListener("input", thrHint);
$("#btn-save-settings").onclick = async () => { await api("PUT", "/api/settings", readSettings()); status("Defaults saved", "", 2000); };

// ---------------------------------------------------------------- tabs
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
function showTab(t) {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x.dataset.tab === t));
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x.id === `tab-${t}`));
}

// ---------------------------------------------------------------- coverage
$("#btn-run").onclick = runCoverage;
async function runCoverage() {
  const on = sites.filter(isTx).map(effSite);
  if (!on.length) { status("Tick at least one location to transmit from", "err", 3000); return; }
  const st = readSettings();
  $("#btn-run").disabled = true;
  status(`Computing coverage for ${on.length} site${on.length > 1 ? "s" : ""}…`);
  try {
    study = await api("POST", "/api/coverage", { sites: on, model: st.model, rx: st.rx, radius_km: st.radius_km, resolution_m: st.resolution_m });
    status(`Done in ${study.elapsed_s} s · ${study.width}×${study.height} cells @ ${fmtLen(study.resolution_m)}`, "", 4000);
    showOverlay(); showTab("display");
    $("#btn-kmz").disabled = false;
  } catch (err) { status(err.message, "err", 6000); }
  finally { $("#btn-run").disabled = false; }
}

function displayQuery() {
  const q = new URLSearchParams({ mode: $("#d-mode").value, step_db: num($("#d-step").value, 6) });
  const mn = num($("#d-min").value), mx = num($("#d-max").value);
  if (mn != null) q.set("min_dbm", mn);
  if (mx != null) q.set("max_dbm", mx);
  return q.toString();
}

async function showOverlay() {
  if (!study) return;
  const q = displayQuery();
  const url = `/api/coverage/${study.id}.png?${q}`;
  if (overlay) overlay.setUrl(url);
  else overlay = L.imageOverlay(url, study.bounds, { opacity: +$("#d-opacity").value, interactive: false }).addTo(map);
  overlay.setBounds(L.latLngBounds(study.bounds));
  try {
    const leg = await api("GET", `/api/coverage/${study.id}/legend?${q}`);
    $("#legend").innerHTML = leg.map((l) => `<div class="lg"><i style="background:${esc(l.color)}"></i>${esc(l.label)}${l.sub ? `<em>${esc(l.sub)}</em>` : ""}</div>`).join("");
  } catch (err) { status(err.message, "err", 5000); }
  renderSummary();
}
function renderSummary() {
  $("#summary").innerHTML = `Area at or above threshold: <b>${fmtArea(study.covered_km2)}</b>
    <table>${study.sites.map((s) => `<tr><td>${esc(s.name)}</td><td>${fmtArea(s.area_km2)}</td>${study.sites.length > 1 ? `<td title="best server">${fmtArea(s.best_server_km2)}</td>` : ""}</tr>`).join("")}</table>
    <p class="hint">Cells ${fmtLen(study.resolution_m)} · terrain z${study.dem_zoom} · ${study.elapsed_s} s</p>`;
}
["#d-mode", "#d-min", "#d-max", "#d-step"].forEach((s) => $(s).addEventListener("change", showOverlay));
$("#d-opacity").addEventListener("input", () => overlay && overlay.setOpacity(+$("#d-opacity").value));
$("#btn-kmz").onclick = () => { if (study) location.href = `/api/coverage/${study.id}.kmz?${displayQuery()}`; };

// hover readout
let hoverTimer, hoverSeq = 0;
map.on("mousemove", (e) => {
  const ro = $("#readout");
  const ll = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
  ro.style.display = "block"; ro.textContent = ll;
  clearTimeout(hoverTimer);
  if (!study) return;
  hoverTimer = setTimeout(async () => {
    const seq = ++hoverSeq;
    try {
      const r = await api("GET", `/api/coverage/${study.id}/at?lat=${e.latlng.lat}&lon=${e.latlng.lng}`);
      if (seq !== hoverSeq) return;
      const lines = (r.values || []).slice(0, 5).map((v) => `${v.name.padEnd(14).slice(0, 14)} ${v.dbm.toFixed(1).padStart(7)} dBm  ${v.s.padEnd(6)} ${v.uv < 1 ? v.uv.toFixed(2) : v.uv.toFixed(1)} µV`);
      ro.textContent = [ll, ...lines].join("\n");
    } catch {}
  }, 120);
});
map.on("mouseout", () => ($("#readout").style.display = "none"));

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
  const ep = endpoint(pt, site);
  pf.pts.push(L.circleMarker([pt.lat, pt.lon], { radius: 6, color: "#111", weight: 2, fillColor: "#fff", fillOpacity: 1 }).addTo(map));
  if (!pf.a) { pf.a = ep; status("Now click the other end", "", 0); return; }
  pf.b = ep;
  pf.line = L.polyline([[pf.a.lat, pf.a.lon], [pf.b.lat, pf.b.lon]], { color: "#111", weight: 2, dashArray: "6 5" }).addTo(map);
  setTool(null); status("");
  setMetric($("#pf-ha"), pf.a.height_m); setMetric($("#pf-hb"), pf.b.height_m);
  runProfile();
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
    <tr><td class="k">Frequency</td><td>${d.freq_mhz} MHz</td></tr>
    <tr><td class="k">Free-space loss</td><td>${d.fspl_db} dB</td></tr>
    <tr><td class="k">ITM path loss</td><td><b>${d.loss_db} dB</b></td></tr>
    <tr><td class="k">Excess over free space</td><td>${d.excess_db} dB</td></tr>
    <tr><td class="k">ITM mode</td><td>${esc(d.mode)}</td></tr>
    ${budgetRow("RX at B (A transmits)", d.ab)}
    ${budgetRow("RX at A (B transmits)", d.ba)}
  </table><p class="hint">Earth bulge drawn for k = 4/3. Terrain ${fmtLen(d.dem_m)}.</p>`;
}

function drawProfile() {
  const raw = pf.data, svg = $("#pf-chart");
  const kx = imp() ? MI / 1000 : 1 / 1000, ky = imp() ? FT : 1;   // metres -> axis units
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

// ---------------------------------------------------------------- boot
(async () => {
  unitLabels();
  setMetric($("#s-radius"), 40.234); setMetric($("#r-height"), 1.524);
  if (location.hash.length > 1) showTab(location.hash.slice(1));
  try { applySettings(await api("GET", "/api/settings")); } catch {}
  thrHint(); mBandSync();
  await loadAll(true);
})();
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (!$("#editor").hidden) $("#editor").hidden = true; else if (tool) setTool(null); } });
