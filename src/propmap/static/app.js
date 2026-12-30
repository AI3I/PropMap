"use strict";
// PropMap frontend: Leaflet map, saved sites, coverage overlay, path profiles.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = null) => (v === "" || v == null || isNaN(+v) ? d : +v);
const dbmToW = (dbm) => +(10 ** (dbm / 10) / 1000).toPrecision(4);
const wToDbm = (w) => 10 * Math.log10(w * 1000);
// Settings → Units, beyond distance: power W | dBm, gain dBi | dBd, coordinates decimal | dms, datum.
// Stored values never change (W, dBi, WGS84 decimal); only what boxes take and text shows first.
let U = { pw: "W", gain: "dBi", coord: "dec", datum: "WGS84" };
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
// Every distance, height and area shows both systems: the chosen one first, the other in
// parentheses ("66 ft (20 m)", "11.7 mi (18.8 km)"). The *1 forms are for tight spots (slider labels).
const fmtLen1 = (m, d = 0) => (m == null ? "—" : imp() ? `${trim(m * FT, d)} ft` : `${trim(m, d)} m`);
const fmtDist1 = (km, d = 1) => (km == null ? "—" : imp() ? `${trim(km * MI, d)} mi` : `${trim(km, d)} km`);
const fmtLen = (m, d = 0) => (m == null ? "—" : imp() ? `${trim(m * FT, d)} ft (${trim(m, d)} m)` : `${trim(m, d)} m (${trim(m * FT, d)} ft)`);
const fmtDist = (km, d = 1) => (km == null ? "—" : imp() ? `${trim(km * MI, d)} mi (${trim(km, d)} km)` : `${trim(km, d)} km (${trim(km * MI, d)} mi)`);
const fmtArea = (km2) => { const a = (+(km2 * MI2).toFixed(1)).toLocaleString(), b = (+km2.toFixed(1)).toLocaleString(); return imp() ? `${a} mi² (${b} km²)` : `${b} km² (${a} mi²)`; };
const both = (m) => (imp() ? `${trim(m * FT, 0)} ft (${trim(m, 0)} m)` : `${trim(m, 0)} m (${trim(m * FT, 0)} ft)`);
// A box tagged data-u holds a value in the chosen unit; these turn it into / from what's stored:
// len -> meters, dist -> km, pw -> watts, gain -> dBi, lat / lon -> WGS84 degrees.
function inMetric(el) {
  const u = el.dataset.u, t = String(el.value ?? "").trim();
  if (u === "lat" || u === "lon") return readPair(el.form)[u === "lat" ? 0 : 1];
  if (u === "pw" || u === "gain") {
    const m = t.match(/^(-?\d*\.?\d+)\s*(dbm|mw|w|dbi|dbd)?$/i); if (!m) return null;
    const v = +m[1], s = (m[2] || (u === "pw" ? U.pw : U.gain)).toLowerCase();
    return s === "dbm" ? dbmToW(v) : s === "mw" ? v / 1000 : s === "dbd" ? +(v + 2.15).toFixed(2) : v;
  }
  const v = num(t); if (v == null) return null;
  return u === "len" ? (imp() ? v / FT : v) : (imp() ? v / MI : v);
}
function setMetric(el, v) {
  const u = el.dataset.u;
  if (u === "lat" || u === "lon") return writeCoord(el, v);
  if (v == null || v === "") { el.value = ""; return; }
  if (u === "pw") { el.value = !(+v > 0) ? "" : U.pw === "dBm" ? trim(wToDbm(+v), 1) : String(+(+v).toPrecision(4)); return; }
  if (u === "gain") { el.value = U.gain === "dBd" ? trim(+v - 2.15, 2) : trim(v, 2); return; }
  const d = u === "len" ? (imp() ? v * FT : v) : (imp() ? v * MI : v);
  el.value = trim(d, u === "len" ? 1 : 2);
}
function unitLabels() {
  document.querySelectorAll(".u-len").forEach((e) => (e.textContent = imp() ? "ft" : "m"));
  document.querySelectorAll(".u-dist").forEach((e) => (e.textContent = imp() ? "mi" : "km"));
  if (typeof resPicks === "function") resPicks();
  document.querySelectorAll(".u-pw").forEach((e) => (e.textContent = U.pw));
  document.querySelectorAll(".u-gain").forEach((e) => (e.textContent = U.gain));
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
  set("un-len", units); set("un-pw", U.pw); set("un-gain", U.gain); set("un-coord", U.coord); set("un-datum", U.datum);
}
// Change any of the units (len: imperial | metric; pw; gain; coord; datum): every tagged box is
// read in the old units and rewritten in the new ones, then labels and text follow.
function setUnits(u, more = {}) {
  const next = { ...U, ...Object.fromEntries(Object.entries(more).filter(([k, v]) => v && k in U)) };
  if ((u || units) === units && JSON.stringify(next) === JSON.stringify(U)) return;
  const vals = [...document.querySelectorAll("input[data-u]")].map((el) => [el, inMetric(el)]);
  units = u || units; U = next;
  localStorage.setItem("propmap.units", units); localStorage.setItem("propmap.unitprefs", JSON.stringify(U));
  vals.forEach(([el, v]) => setMetric(el, v));
  const dr = defRadiusKm(); defsFill(dr, num($("#def-res").value));
  unitLabels(); renderSites(); renderRadios(); radiusPicks(); coordHint();
  if (study) renderSummary();
  if (pf.data && !$("#drawer").hidden) { drawProfile(); profileStats(); }
}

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
function busy(msg, key, estimate = null, fallback = null) {   // fallback: used when this kind of job has no timing record yet
  const times = JSON.parse(localStorage.getItem("propmap.timing") || "{}")[key] || [];
  const est = estimate ?? (times.length ? times.reduce((a, b) => a + b, 0) / times.length : fallback);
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
  // Plain: pale land, white roads, no forests or shading, so the coverage stands out; names and
  // county lines come from the place-names layer above the coverage
  "Plain": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 16, attribution: "Base © Esri, HERE, Garmin, © OpenStreetMap contributors" }),
  "Streets": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }),
  "Topographic": L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)" }),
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
// ---------------------------------------------------------------- Plus Codes (Open Location Code)
// Google's open standard (Apache 2.0), worked out here with no service involved. A full code
// (87G2RVXJ+5M) is about 14 m square; a short one (RVXJ+5M) needs a nearby place to complete it.
const OLC = "23456789CFGHJMPQRVWX";
function plusCode(lat, lon) {
  lat = Math.min(90, Math.max(-90, lat)); if (lat === 90) lat -= 0.000125;
  lon = ((((lon + 180) % 360) + 360) % 360);
  let la = Math.floor((lat + 90) * 8000 + 1e-7), lo = Math.floor(lon * 8000 + 1e-7), out = "";   // whole 1/8000-degree cells
  for (let i = 0, div = 160000; i < 5; i++, div /= 20) {
    const dl = Math.floor(la / div), dn = Math.floor(lo / div);
    out += OLC[Math.min(19, dl)] + OLC[Math.min(19, dn)]; la -= dl * div; lo -= dn * div;
    if (i === 3) out += "+";
  }
  return out;
}
// Center of a full code (8 digits, "+", 2 or more), or null. Whole cells first (1/8000 degree, then
// the grid refinement of 5 rows x 4 columns per extra digit), so there's no rounding drift.
function fromPlusCode(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!/^[23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{2,}$/.test(c)) return null;
  const d = c.replace("+", "");
  let la = 0, lo = 0;
  for (let i = 0, div = 160000; i < 10; i += 2, div /= 20) { la += OLC.indexOf(d[i]) * div; lo += OLC.indexOf(d[i + 1]) * div; }
  let rl = 1, rn = 1, fl = 0, fn = 0;   // refinement within the 1/8000-degree cell
  for (const ch of d.slice(10, 15)) { const k = OLC.indexOf(ch); rl /= 5; rn /= 4; fl += Math.floor(k / 4) * rl; fn += (k % 4) * rn; }
  return { lat: +((la + fl + rl / 2) / 8000 - 90).toFixed(7), lon: +((lo + fn + rn / 2) / 8000 - 180).toFixed(7) };
}
// A short code (RVXJ+5M) completed with the full code nearest to a reference point, or null
function recoverPlusCode(short, refLat, refLon) {
  const c = String(short || "").trim().toUpperCase(), sep = c.indexOf("+");
  if (!/^[23456789CFGHJMPQRVWX]{2,6}\+[23456789CFGHJMPQRVWX]{2,}$/.test(c) || sep % 2) return null;
  const pad = 8 - sep, res = 20 ** (2 - pad / 2);
  const full = plusCode(refLat, refLon).slice(0, pad) + c;
  const ctr = fromPlusCode(full); if (!ctr) return null;
  let { lat, lon } = ctr;
  if (refLat + res / 2 < lat && lat - res >= -90) lat -= res; else if (refLat - res / 2 > lat && lat + res <= 90) lat += res;
  if (refLon + res / 2 < lon) lon -= res; else if (refLon - res / 2 > lon) lon += res;
  return { lat: +lat.toFixed(6), lon: +(((lon + 540) % 360) - 180).toFixed(6) };
}
// ---------------------------------------------------------------- place search
// Coordinates and grid squares are read here; anything else goes to /api/geocode (OpenStreetMap).
const searchLayer = L.layerGroup().addTo(map);
function parsePlace(q) {
  const pc = fromPlusCode(q.trim());
  if (pc) return [{ name: `Plus Code ${q.trim().toUpperCase()}`, lat: pc.lat, lon: pc.lon, kind: "plus code", zoom: 17 }];
  const sm = q.trim().match(/^([23456789CFGHJMPQRVWX]{2,6}\+[23456789CFGHJMPQRVWX]{2,})\s*$/i);
  if (sm) { const c = map.getCenter(), r = recoverPlusCode(sm[1], c.lat, c.lng); if (r) return [{ name: `Plus Code ${sm[1].toUpperCase()} (near the map center)`, lat: r.lat, lon: r.lon, kind: "plus code", zoom: 17 }]; }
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
    d.innerHTML = `<b>${esc(short)}</b><br>${short === p.name ? "" : `<span class="meta">${esc(p.name)}</span><br>`}${coordText(p.lat, p.lon)} · ${maidenhead(p.lat, p.lon)} · ${plusCode(p.lat, p.lon)}
      <div class="popup-actions"><button data-a="pin">＋ Pin here</button><button data-a="clear">✕ Clear search marker</button></div>`;
    d.querySelector('[data-a="pin"]').onclick = () => { m.closePopup(); searchLayer.clearLayers(); openEditor({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), name: ["coordinates", "grid square", "plus code"].includes(p.kind) ? "" : short }); };
    d.querySelector('[data-a="clear"]').onclick = () => searchLayer.clearLayers();
    return d;
  }).openPopup();
}
$("#search").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("#search-q").value.trim(), box = $("#search-res");
  if (!q) return;
  let res = parsePlace(q);
  // a short Plus Code with a place name ("RVXJ+5M Butler, PA"): find the place, complete the code near it
  const sp = !res && q.match(/^([23456789CFGHJMPQRVWX]{2,6}\+[23456789CFGHJMPQRVWX]{2,})[\s,]+(.+)$/i);
  if (sp) {
    box.hidden = false; box.innerHTML = `<div class="sr-note">Searching…</div>`;
    try {
      const near = (await api("GET", `/api/geocode?q=${encodeURIComponent(sp[2])}`))[0];
      const r = near && recoverPlusCode(sp[1], near.lat, near.lon);
      res = r ? [{ name: `Plus Code ${sp[1].toUpperCase()}, ${near.name}`, lat: r.lat, lon: r.lon, kind: "plus code", zoom: 17 }] : [];
    } catch (err) { box.innerHTML = `<div class="sr-note bad">${esc(err.message)}</div>`; return; }
  }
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
// Pins for locations that aren't in the study: on or off as you choose (Settings → Map defaults sets
// how the map opens; the Layers menu and Results checkbox change it for now). Study sites always show.
let pinsQuiet = false;   // Leaflet's layer menu reports our own add/remove as overlay events too
function setOtherPins(on) {
  pinsQuiet = true;
  on ? otherPins.addTo(map) : otherPins.remove();
  pinsQuiet = false;
  const cb = $("#other-pins"); if (cb) cb.checked = on;
  layersCtl._update?.();
}
$("#other-pins").addEventListener("change", (e) => setOtherPins(e.target.checked));
map.on("overlayadd overlayremove", (e) => { if (e.layer === otherPins && !pinsQuiet) setOtherPins(e.type === "overlayadd"); });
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
// Power boxes take watts or dBm; dBm is turned into watts when you leave the box (capture: before other handlers)
// Power and gain boxes: a value typed with another unit ("47 dBm", "0 dBd") is rewritten in the
// chosen one when you leave the box (capture: before other handlers read it)
const QSEL = "input[data-u=pw], input[data-u=gain]";
document.addEventListener("change", (e) => {
  const el = e.target;
  if (!el.matches?.(QSEL)) return;
  const v = inMetric(el); if (v != null) setMetric(el, v);
}, true);

// Sites → ＋ Location: a blank editor to type coordinates (or a grid square) for a place you know.
$("#btn-new-site").onclick = () => openEditor({});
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
  return `repeater ${o}` + (e.rx_site ? ` · RX at ${e.rx_site.name}` : e.duplexer_db ? ` · duplexer ${fmtU(e.duplexer_db, "dB")}` : "");
}
// Levels, losses, gains and power read the same everywhere: at most one decimal, ".0" dropped
// (-113 dBm, -71.5 dBm, 6 dBi, 2.5 W).
const n1 = (x) => (x == null || x === "" || isNaN(+x) ? "—" : String(+(+x).toFixed(1)));
const fmtU = (x, u) => {
  if (n1(x) === "—") return "—";
  if (u === "W" && +x > 0) return U.pw === "dBm" ? `${n1(wToDbm(+x))} dBm (${wText(+x)})` : `${wText(+x)} (${n1(wToDbm(+x))} dBm)`;
  if (u === "dBi") return U.gain === "dBd" ? `${n1(+x - 2.15)} dBd (${n1(x)} dBi)` : `${n1(x)} dBi (${n1(+x - 2.15)} dBd)`;
  return `${n1(x)} ${u}`;
};
// watts with sensible precision: 0.25 W, 5 W, 158 W
const wText = (w) => `${w < 1 ? +w.toPrecision(2) : n1(w)} W`;
// NAD83, the datum the FCC and frequency coordinators use. PropMap stores GPS (WGS84) coordinates;
// NAD83(2011) is about 1-2 m away across North America. NGS ITRF2008 -> NAD83(2011) 14-parameter
// Helmert (epoch 1997.0 with rates, taken to today); WGS84(G1762) agrees with ITRF2008 to centimeters.
function toNad83(lat, lon, h = 0, epoch = 1970 + Date.now() / 3.15576e10) {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), d = Math.PI / 180, mas = d / 3600000;
  const dt = epoch - 1997;
  const T = [0.99343 + 0.00079 * dt, -1.90331 - 0.00060 * dt, -0.52655 - 0.00134 * dt];
  const R = [(25.91467 + 0.06667 * dt) * mas, (-9.42645 - 0.75744 * dt) * mas, (-11.59935 - 0.05133 * dt) * mas];
  const s = (1.71504 - 0.10201 * dt) * 1e-9;
  const p = lat * d, l = lon * d, N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const X = (N + h) * Math.cos(p) * Math.cos(l), Y = (N + h) * Math.cos(p) * Math.sin(l), Z = (N * (1 - e2) + h) * Math.sin(p);
  const X2 = T[0] + (1 + s) * X + R[2] * Y - R[1] * Z;
  const Y2 = T[1] - R[2] * X + (1 + s) * Y + R[0] * Z;
  const Z2 = T[2] + R[1] * X - R[0] * Y + (1 + s) * Z;
  const lon2 = Math.atan2(Y2, X2), pp = Math.hypot(X2, Y2);
  let lat2 = Math.atan2(Z2, pp * (1 - e2));
  for (let i = 0; i < 6; i++) { const N2 = a / Math.sqrt(1 - e2 * Math.sin(lat2) ** 2); lat2 = Math.atan2(Z2 + e2 * N2 * Math.sin(lat2), pp); }
  return [lat2 / d, lon2 / d];
}
const dmsPart = (v, pos, neg) => {
  const a = Math.abs(v); let d = Math.floor(a), m = Math.floor((a - d) * 60), sec = Math.round(((a - d) * 60 - m) * 600) / 10;
  if (sec >= 60) { sec = 0; m += 1; } if (m >= 60) { m = 0; d += 1; }
  return `${d}° ${String(m).padStart(2, "0")}′ ${sec.toFixed(1).padStart(4, "0")}″ ${v < 0 ? neg : pos}`;
};
// NAD83 covers North America (incl. Alaska, Puerto Rico); elsewhere there's nothing to show
const inNad83 = (lat, lon) => lat >= 14 && lat <= 85 && lon >= -180 && lon <= -50;
const dmsText = (lat, lon) => `${dmsPart(lat, "N", "S")}, ${dmsPart(lon, "E", "W")}`;
// "40.8480, -79.8842" or "40°50'52.8"N 79°53'03.0"W" / "40 50 52.8 N, 79 53 3 W" -> [lat, lon], else null
function parseCoordPair(text) {
  const t = (text || "").trim();
  let m = t.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (m) return Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? [+m[1], +m[2]] : null;
  const part = String.raw`(\d+(?:\.\d+)?)\s*[°d:\s]\s*(?:(\d+(?:\.\d+)?)\s*['′m:\s]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″]|''|s)?\s*)?([NSEW])`;
  m = t.toUpperCase().match(new RegExp(`^${part}[\\s,;]*${part}$`));
  if (!m) return null;
  const v = (d, mi, se, h) => (+d + (+mi || 0) / 60 + (+se || 0) / 3600) * (h === "S" || h === "W" ? -1 : 1);
  let a = v(m[1], m[2], m[3], m[4]), o = v(m[5], m[6], m[7], m[8]);
  if ("EW".includes(m[4])) [a, o] = [o, a];
  return Math.abs(a) <= 90 && Math.abs(o) <= 180 ? [+a.toFixed(6), +o.toFixed(6)] : null;
}
// Coordinates in the chosen format and datum (NAD83 only inside North America)
const datumOf = (lat, lon) => (U.datum === "NAD83" && inNad83(lat, lon) ? "NAD83" : "WGS84");
const toDatum = (lat, lon) => (datumOf(lat, lon) === "NAD83" ? toNad83(lat, lon) : [lat, lon]);
function fromDatum(a, o) {          // shown datum -> WGS84 (inverse by iteration; centimeters)
  if (!(U.datum === "NAD83" && inNad83(a, o))) return [a, o];
  let la = a, lo = o;
  for (let i = 0; i < 3; i++) { const [na, no] = toNad83(la, lo); la -= na - a; lo -= no - o; }
  return [+la.toFixed(7), +lo.toFixed(7)];
}
const coordOne = (v, axis) => (U.coord === "dms" ? dmsPart(v, axis === "lat" ? "N" : "E", axis === "lat" ? "S" : "W") : String(+v.toFixed(6)));
const coordText = (lat, lon) => { const [a, o] = toDatum(lat, lon); return U.coord === "dms" ? dmsText(a, o) : `${a.toFixed(5)}, ${o.toFixed(5)}`; };
// The other forms, for the editor and popups (whatever the boxes / first line already show is left out)
function coordLines(lat, lon) {
  const key = `${U.coord}|${datumOf(lat, lon)}`;
  return [["dec|WGS84", `WGS84: ${lat.toFixed(6)}, ${lon.toFixed(6)}`], ["dms|WGS84", `WGS84: ${dmsText(lat, lon)}`],
    ...(inNad83(lat, lon) ? [["dms|NAD83", `NAD83: ${nad83Text(lat, lon)}`]] : []), ["plus", `Plus Code: ${plusCode(lat, lon)}`]]
    .filter(([k]) => k !== key).map(([, t]) => t).join("\n");
}
// one coordinate typed: decimal (sign or hemisphere letter) or degrees/minutes/seconds
function parseCoordOne(text) {
  const t = String(text || "").trim().toUpperCase(); if (!t) return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return +t;
  const m = t.match(/^(-?)(\d+(?:\.\d+)?)\s*[°D:\s]?\s*(?:(\d+(?:\.\d+)?)\s*['′M:\s]?\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″]|''|S(?=\s*[NSEW]?$))?\s*)?([NSEW])?$/);
  if (!m) return null;
  const v = +m[2] + (+m[3] || 0) / 60 + (+m[4] || 0) / 3600;
  return (m[1] === "-" || m[5] === "S" || m[5] === "W" ? -1 : 1) * v;
}
// The editor's two boxes: keep the exact stored position unless the text was changed
function readPair(f) {
  const a = f.elements.lat, o = f.elements.lon;
  if (a.dataset.shown != null && a.value === a.dataset.shown && o.value === o.dataset.shown && a.dataset.wgs !== "") return [num(a.dataset.wgs), num(o.dataset.wgs)];
  const la = parseCoordOne(a.value), lo = parseCoordOne(o.value);
  if (la == null || lo == null || Math.abs(la) > 90 || Math.abs(lo) > 180) return [la, lo];
  return fromDatum(la, lo);
}
function writeCoord(el, v) {
  const f = el.form, a = f.elements.lat, o = f.elements.lon;
  el.dataset.wgs = v ?? "";
  const la = num(a.dataset.wgs), lo = num(o.dataset.wgs);
  if (la == null || lo == null) { el.value = v == null || v === "" ? "" : coordOne(+v, el.dataset.u); delete a.dataset.shown; delete o.dataset.shown; return; }
  const [x, y] = toDatum(la, lo);
  a.value = coordOne(x, "lat"); o.value = coordOne(y, "lon"); a.dataset.shown = a.value; o.dataset.shown = o.value;
}
const writePair = (f, lat, lon) => { f.elements.lat.dataset.wgs = ""; setMetric(f.elements.lat, lat); setMetric(f.elements.lon, lon); };
const nad83Text = (lat, lon) => { if (!inNad83(lat, lon)) return ""; const [a, o] = toNad83(lat, lon); return `${dmsPart(a, "N", "S")}, ${dmsPart(o, "E", "W")}`; };
const fmtMHz = (f) => (f == null || f === "" ? null : `${mhz4(f)} MHz`);
const eirpText = (p, g, l) => {
  if (!p) return "";
  const eirp = 10 * Math.log10(p * 1000) + (g || 0) - (l || 0);
  const pair = (d) => (U.pw === "dBm" ? `${n1(d)} dBm = ${wText(10 ** (d / 10) / 1000)}` : `${wText(10 ** (d / 10) / 1000)} = ${n1(d)} dBm`);
  return `EIRP ${pair(eirp)}  ·  ERP ${pair(eirp - 2.15)}`;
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

// My locations are the user's own unshared ones; shared locations (anyone's, including your own
// once shared) get their own section further down, so they don't crowd your own work.
const isMine = (s) => !s.shared;
let showShared = (() => { try { return localStorage.getItem("propmap.showShared") !== "0"; } catch { return true; } })();
function siteRowsHTML(list) {
  const groups = {};
  const az = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  [...list].sort((a, b) => az(a.name, b.name)).forEach((s) => (groups[s.group || "Ungrouped"] ||= []).push(s));
  return Object.entries(groups).sort(([a], [b]) => (a === "Ungrouped") - (b === "Ungrouped") || az(a, b)).map(([g, rows]) => `
    <div class="group-h">${esc(g)}</div>
    ${rows.map((s) => `
      <div class="site${isTx(s) ? " sel" : ""}" data-id="${esc(s.id)}">
        <span class="dot" style="background:${esc(s.color || "#e6194b")}"></span>
        <div class="grow"><div class="nm">${esc(s.name)}${isTx(s) ? ` <span class="badge tx">study site</span>` : ""}${s.shared ? ` <span class="badge shared" title="${s.mine ? "You shared this" : `Shared by ${esc(s.owner_name)}`}">${s.mine ? "yours" : `by ${esc(s.owner_name)}`}</span>` : ""}</div><div class="meta">${esc(siteMeta(s))}</div></div>
        <button type="button" class="secondary small site-edit" title="${canEditSite(s) ? "Edit" : "View"} this location" aria-label="${canEditSite(s) ? "Edit" : "View"} ${esc(s.name)}">${canEditSite(s) ? "✎ Edit" : "View"}</button>
      </div>`).join("")}`).join("");
}
document.getElementById("btn-shared-toggle").onclick = () => {
  showShared = !showShared;
  try { localStorage.setItem("propmap.showShared", showShared ? "1" : "0"); } catch { /* private mode */ }
  renderSites();
};
function renderSites() {
  const own = sites.filter(isMine), shared = sites.filter((s) => !isMine(s));
  $("#site-list").innerHTML = own.length ? siteRowsHTML(own)
    : `<div class="empty">No locations of your own yet.<br>Double-click the map (or use <b>＋ Pin</b>), or import a CSV.</div>`;
  $("#shared-box").hidden = !shared.length;
  $("#shared-count").textContent = shared.length ? `(${shared.length})` : "";
  $("#shared-list").innerHTML = showShared ? siteRowsHTML(shared) : "";
  $("#shared-list").hidden = $("#shared-hint").hidden = !showShared;
  $("#btn-shared-toggle").textContent = showShared ? "Hide" : "Show";
  $("#group-names").innerHTML = [...new Set(own.map((s) => s.group).filter(Boolean))].map((g) => `<option value="${esc(g)}">`).join("");
  document.querySelectorAll("#site-list .site, #shared-list .site").forEach((row) => {
    row.onclick = (e) => {
      const s = sites.find((x) => x.id === row.dataset.id);
      if (e.ctrlKey || e.metaKey || e.shiftKey) setStudy(isTx(s) ? studyIds.filter((id) => id !== s.id) : [...studyIds, s.id]);
      else setStudy([s.id]);
      map.panTo([s.lat, s.lon]);
    };
    row.ondblclick = () => openEditor(sites.find((x) => x.id === row.dataset.id));
    row.querySelector(".site-edit").onclick = (e) => { e.stopPropagation(); openEditor(sites.find((x) => x.id === row.dataset.id)); };
  });
  drawMarkers();
}

function renderStudySite() {
  const el = $("#study-site"); if (!el) return;
  const az = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const sorted = [...sites].sort(az);
  const opt = (sel) => (s) => `<option value="${esc(s.id)}" ${s.id === sel ? "selected" : ""}>${esc(s.name)}</option>`;
  const opts = (sel, skip) => {
    const pick = sorted.filter((s) => s.id === sel || !skip.includes(s.id));
    const own = pick.filter(isMine), shared = pick.filter((s) => !isMine(s));
    return `<option value="">— pick a location —</option>` + (shared.length
      ? `<optgroup label="My locations">${own.map(opt(sel)).join("")}</optgroup><optgroup label="Shared locations">${shared.map(opt(sel)).join("")}</optgroup>`
      : own.map(opt(sel)).join(""));
  };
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
  setMetric($("#tx-p"), tx.power_w); setMetric($("#tx-g"), tx.gain_dbi); $("#tx-l").value = tx.loss_db ?? "";
  setMetric($("#tx-h"), num(tx.height_m)); $("#tx-h").placeholder = main ? `usual: ${fmtLen(main.height_m)}` : "";
  const r = txRadio();
  $("#tx-az-l").hidden = !(r && num(r.bw)); $("#tx-az").value = tx.az ?? 0;
  const rpt = r?.kind === "repeater";
  $("#tx-rx-l").hidden = !rpt;
  if (rpt) {
    $("#tx-rx").innerHTML = `<option value="">Same site (duplexer, ${fmtU(num(r.duplexer_db, 0), "dB")} per path)</option>` +
      [...sites].filter((x) => x.id !== main?.id).sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => `<option value="${esc(x.id)}">Split site: receive at ${esc(x.name)} (${esc(fmtLen(x.height_m))})</option>`).join("");
    $("#tx-rx").value = tx.rx_site_id || ""; if ($("#tx-rx").value !== (tx.rx_site_id || "")) $("#tx-rx").value = "";
  }
  const e = main ? effSite(main) : null;
  $("#tx-info").textContent = !e ? "" : (tx.src === "profile" && !r) ? "Pick a template or one of your radios, or switch to Enter details."
    : [r ? `${r.name}: ${fmtU(r.power_w, "W")}, ${fmtU(r.gain_dbi ?? 0, "dBi")}, ${fmtU(r.loss_db ?? 0, "dB")} feedline` : "", e.duplex ? repeaterText(e) : "", eirpText(e.power_w, e.gain_dbi, e.loss_db + (e.duplex && !e.rx_site ? e.duplexer_db : 0))].filter(Boolean).join(" · ");
}
function txFromForm() {
  tx = { ...tx, power_w: inMetric($("#tx-p")), gain_dbi: inMetric($("#tx-g")), loss_db: num($("#tx-l").value),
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
    if (!tx && s.shared && !showShared) continue;   // shared locations hidden (Sites tab), unless in the study
    const m = L.marker([s.lat, s.lon], { icon: markerIcon(s), draggable: false, title: s.name, zIndexOffset: tx ? 1000 : 0 }).addTo(tx ? map : otherPins);
    m.bindTooltip(s.name, { direction: "top", offset: [0, tx ? -14 : -20], permanent: tx, className: tx ? "tx-label" : "" });
    m.bindPopup(() => {
      const d = document.createElement("div");
      d.innerHTML = `<b>${esc(s.name)}</b>${s.notes ? `<br><i>${esc(s.notes)}</i>` : ""}<br><span class="meta">${esc(siteMeta(s))}</span><br>${coordText(s.lat, s.lon)} <span class="meta">(${datumOf(s.lat, s.lon)})</span><br><span class="meta">${esc(coordLines(s.lat, s.lon)).replace(/\n/g, "<br>")}</span>
        <div class="popup-actions"><button data-a="cov">▶ Run coverage from here</button>${tx ? "" : `<button data-a="add" title="Add to the current study as another site of the same system">＋ Add to this study</button>`}<button data-a="pf">⟋ Path profile from here</button>${canEditSite(s) ? `<button data-a="move" title="Unlock this pin so you can drag it to a new spot">✥ Move pin</button><button data-a="edit">✎ Edit location</button>` : `<button data-a="edit">View location</button>`}</div>`;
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
      status(`${s.name} moved to ${coordText(s.lat, s.lon)}`, "", 4000);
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
    <div class="meta">${esc(fmtMHz(r.freq_mhz))} · ${fmtU(r.power_w, "W")} · ${fmtU(r.gain_dbi ?? 0, "dBi")} · ${fmtU(r.loss_db ?? 0, "dB")} loss</div></div></div>`;
}
let templatesOpen = null;
function renderRadios() {
  const el = $("#radio-list");
  const mine = radios.filter((r) => !r.template), tpl = radios.filter((r) => r.template);
  if (templatesOpen === null) templatesOpen = !mine.length;
  el.innerHTML = (mine.length ? mine.map(radioRow).join("") : `<div class="empty small-empty">No radios of your own yet. Start from a template below, or use <b>＋ Radio</b>.</div>`) +
    `<details class="templates" ${templatesOpen ? "open" : ""}><summary>Templates (${tpl.length}) <span class="meta">starting points; saving one makes your own copy</span></summary>
      ${templateGroups(tpl)}
      <div class="row gap"><button class="secondary small" id="btn-restore-tpl">Restore missing templates</button></div></details>`;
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
  const opt = (r) => `<option value="${esc(r.id)}">${esc(r.name)} — ${esc(fmtMHz(r.freq_mhz))}, ${fmtU(r.power_w, "W")}</option>`;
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
// shared locations: only Site Managers and administrators change them
const canEditSite = (s) => !s.shared || !!meUser?.sites;
function openEditor(s) {
  editing = s;
  const isNew = !s.id;
  $("#ed-title").textContent = isNew ? "New location" : `Edit ${s.name}`;
  // shared locations: only Site Managers and administrators share, unshare, edit or delete them
  const admin = !!meUser?.sites, locked = !isNew && !!s.shared && !admin;
  $("#ed-delete").style.visibility = isNew || locked ? "hidden" : "visible";
  $("#ed-save").hidden = locked;
  $("#ed-shared").checked = !!s.shared;
  $("#ed-shared").disabled = !admin;
  $("#ed-shared").closest("label").hidden = !admin && !s.shared;
  $("#ed-owner").hidden = !s.shared || isNew;
  $("#ed-owner").textContent = locked ? `Shared${s.mine ? "" : ` by ${s.owner_name}`}: view only. Only a Site Manager or an administrator can change it.`
    : s.shared && !s.mine ? `Shared by ${s.owner_name}.` : "";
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
  const [lat, lon] = readPair(form);
  $("#ed-ground").textContent = "…";
  $("#ed-nad83").textContent = lat == null || lon == null ? "" : coordLines(lat, lon);
  if (lat == null || lon == null) { $("#ed-ground").textContent = "—"; return; }
  if (document.activeElement !== $("#ed-grid")) $("#ed-grid").value = maidenhead(lat, lon);
  $("#ed-nad83").textContent = coordLines(lat, lon);
  try { const r = await api("GET", `/api/elevation?lat=${lat}&lon=${lon}`); $("#ed-ground").textContent = `${both(r.elevation_m)} ASL`; }
  catch { $("#ed-ground").textContent = "unavailable"; }
}
form.elements.lat.addEventListener("change", fetchGround);
// Pasting "lat, lon" (as maps and spreadsheets copy them) into either box fills both.
for (const f of ["lat", "lon"]) form.elements[f].addEventListener("paste", (e) => {
  const txt = e.clipboardData?.getData("text") || "", pc = fromPlusCode(txt.trim());
  const c = pc ? [pc.lat, pc.lon] : parseCoordPair(txt);
  if (!c) return;
  e.preventDefault();
  if (pc) writePair(form, pc.lat, pc.lon);
  else { form.elements.lat.value = coordOne(c[0], "lat"); form.elements.lon.value = coordOne(c[1], "lon"); }   // a typed pair is in the chosen datum
  fetchGround();
});
form.elements.lon.addEventListener("change", fetchGround);
for (const f of ["lat", "lon"]) form.elements[f].addEventListener("input", () => {
  const [lat, lon] = readPair(form);
  if (lat != null && lon != null) { $("#ed-grid").value = maidenhead(lat, lon); $("#ed-nad83").textContent = coordLines(lat, lon); }
});
$("#ed-grid").addEventListener("input", () => {
  const c = fromMaidenhead($("#ed-grid").value);
  $("#ed-grid").classList.toggle("bad-input", !!$("#ed-grid").value.trim() && !c);
  if (!c) return;
  writePair(form, c.lat, c.lon);
});
$("#ed-grid").addEventListener("change", () => { if (fromMaidenhead($("#ed-grid").value)) fetchGround(); });
// Joining a group takes on its color; the color can still be changed afterwards.
form.elements.group.addEventListener("change", () => { const gc = groupColor(form.elements.group.value, editing?.id); if (gc) form.elements.color.value = gc; colorPickRender(); edGroupSync(); });
form.elements.color.addEventListener("input", () => { colorPickRender(); edGroupSync(); });
$("#ed-group-all").onclick = async () => {
  const g = form.elements.group.value.trim().toLowerCase(), col = form.elements.color.value;
  const list = sites.filter((x) => x.id !== editing?.id && canEditSite(x) && (x.group || "").trim().toLowerCase() === g && x.color !== col);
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
  for (const k of ["owner_name", "mine"]) delete doc[k];
  doc.shared = $("#ed-shared").checked;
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
  const g1 = (g) => (U.gain === "dBd" ? `${+(g - 2.15).toFixed(1)} dBd` : `${g} dBi`);
  const antOpt = ([k, a]) => `<option value="${k}">${esc(a.label)}${a.gains ? ` · ${g1(a.gains[0])} / ${g1(a.gains[1])} (2 m / 70 cm)` : a.gain != null ? ` · ${g1(a.gain)}` : ""}${a.bw ? `, ${a.bw}° beam` : ""}</option>`;
  rform.elements.antenna.innerHTML = antOpt(["custom", ANTENNAS.custom]) + ANT_GROUPS.filter((g) => g !== "Other").map((g) =>
    `<optgroup label="${esc(g)}">${Object.entries(ANTENNAS).filter(([, a]) => a.group === g).map(antOpt).join("")}</optgroup>`).join("");
  rform.elements.duplexer.innerHTML = Object.entries(DUPLEXERS).map(([k, x]) => `<option value="${k}">${esc(x.label)}</option>`).join("");
  for (const el of rform.elements) if (el.name) el.dataset.u ? setMetric(el, d[el.name]) : (el.value = d[el.name] ?? "");
  fmtMHzInputs(rform);
  if (!rform.elements.antenna.value) rform.elements.antenna.value = "custom";
  if (!rform.elements.duplexer.value) rform.elements.duplexer.value = "cavity";
  rdBandSync(); radioKindSync(false); radioInfo();
  $("#radio-editor").hidden = false; rform.elements.name.focus();
}
const radioInfo = () => {
  const dup = rform.elements.kind.value === "repeater" ? num(rform.elements.duplexer_db.value, 0) : 0;
  $("#rd-erp").textContent = eirpText(inMetric(rform.elements.power_w) ?? 0, inMetric(rform.elements.gain_dbi) ?? 0, num(rform.elements.loss_db.value, 0) + dup)
    + (dup ? `  (after ${fmtU(dup, "dB")} duplexer)` : "");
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
  $("#rd-rpt-note").textContent = plan ? `${plan.band}: ${plan.note} Typical cavity duplexer ≈ ${fmtU(plan.cavity, "dB")} per path; use your unit's spec sheet if you have it.`
    : "No standard repeater sub-band at this frequency: enter the input frequency.";
}
rform.elements.kind.addEventListener("change", () => radioKindSync(true));
rform.elements.duplexer.addEventListener("change", () => { radioKindSync(true); radioInfo(); });
// a dual-band antenna's gain follows the frequency
const antFollow = () => { const a = ANTENNAS[rform.elements.antenna.value]; if (a?.gains) setMetric(rform.elements.gain_dbi, antGain(a, num(rform.elements.freq_mhz.value))); };
rform.elements.freq_mhz.addEventListener("change", () => { antFollow(); radioKindSync(true); radioInfo(); });
$("#rd-band").addEventListener("change", () => { antFollow(); radioKindSync(true); radioInfo(); });
rform.elements.input_mhz.addEventListener("input", () => radioKindSync(false));
$("#rd-offset").addEventListener("change", () => {
  const v = $("#rd-offset").value;
  if (v === "custom") { rform.elements.input_mhz.focus(); rform.elements.input_mhz.select(); return; }
  rform.elements.input_mhz.value = mhz4(num(rform.elements.freq_mhz.value, 0) + +v);
  radioKindSync(false);
});
rform.elements.antenna.addEventListener("change", () => {
  const a = ANTENNAS[rform.elements.antenna.value], g = antGain(a, num(rform.elements.freq_mhz.value));
  if (g != null) setMetric(rform.elements.gain_dbi, g);
  if (a) { rform.elements.bw.value = a.bw ?? ""; rform.elements.fb.value = a.fb ?? ""; }
  radioKindSync(false); radioInfo();
});
rform.elements.gain_dbi.addEventListener("input", () => {
  const a = ANTENNAS[rform.elements.antenna.value];
  const g = antGain(a, num(rform.elements.freq_mhz.value));
  if (g != null && Math.abs((inMetric(rform.elements.gain_dbi) ?? NaN) - g) > 0.01) rform.elements.antenna.value = "custom";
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
  for (const el of rform.elements) if (el.name) doc[el.name] = el.dataset.u ? inMetric(el) : el.type === "number" ? num(el.value) : el.value.trim();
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
  const cols = ["name", "group", "lat", "lon", lenCol, "color", "notes", "grid", "nad83", "plus_code"];
  const r1 = (v, k) => (v == null || v === "" ? "" : +(+v * k).toFixed(2));
  const rows = sites.map((s) => [s.name, s.group, s.lat, s.lon, r1(s.height_m, imp() ? FT : 1), s.color, s.notes, maidenhead(s.lat, s.lon), nad83Text(s.lat, s.lon), plusCode(s.lat, s.lon)]);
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
    const old = sites.find((s) => canEditSite(s) && s.name.toLowerCase() === name.toLowerCase());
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
  for (const s of list) {
    const d = { ...s }; for (const k of LEGACY_SITE_FIELDS) delete d[k];
    const cur = d.id && sites.find((x) => x.id === d.id);
    if (cur && !canEditSite(cur)) delete d.id;   // a shared location you can't change: import a copy of your own
    await api("PUT", "/api/sites", d);
  }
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
    <td><input data-f="power_w" type="text" inputmode="decimal" data-u="pw" title="In the power unit chosen in Settings, or type the unit: 47 dBm, 50 W, 500 mW"></td><td><input data-f="gain_dbi" type="text" inputmode="decimal" data-u="gain" title="In the gain unit chosen in Settings, or type the unit: 2.15 dBi, 0 dBd"${d.portable ? ` placeholder="TSB-88" title="Starts at the TSB-88 Table D 4 handheld antenna for the band (head level, body loss included): −7.9 dBi on 2 m and 1.25 m, −3.9 dBi on 70 cm, −2.9 dBi on 33 cm and 23 cm, −12.9 dBi on 10 m and 6 m. Blank = that figure for the study frequency."` : ""}></td>
    <td><input data-f="height_m" data-u="len" type="number" step="any"></td>
    <td><input data-f="fixed" type="checkbox"></td></tr>`).join("");
  const dirSel = `<select data-f="direction" title="Which way it must work"><option value="two-way">Both ways</option><option value="up">You → site</option><option value="down">Site → you</option></select>`;
  $("#modes-body").innerHTML = MODE_DEFAULTS.map((m) => `<div class="mode-card" data-m="${m.key}" title="${esc(m.note)}">
    <div class="mc-head"><b>${esc(m.name)}</b>${dirSel}</div>
    ${m.tech ? `<div class="mc-body">
      <label class="mc-tech">Technology<select data-f="tech">${Object.entries(LMR_TECH).filter(([k]) => (m.tech.startsWith("fm") ? k.startsWith("fm") : !k.startsWith("fm"))).map(([k, t]) => `<option value="${k}">${esc(t.name)}</option>`).join("")}</select></label>
      <label title="Your radio's reference sensitivity: 12 dB SINAD (analog) or 5% BER (digital). 0.25 µV = −119 dBm.">Radio sensitivity (dBm)<input data-f="ref_dbm" type="number" step="any"></label>
      <label title="TSB-88 faded performance threshold: the median signal needed for the voice quality below">Needs<output data-f="need"></output></label>
    </div>` : `<div class="mc-body"><label>Needs (dBm)<input data-f="required_dbm" type="number" step="any"></label><span class="meta">estimated: a typical receive level for this mode, not a TSB-88 figure (TSB-88 has none for data)</span></div>`}
  </div>`).join("");
}
// Switch the Users tables between voice and data, keeping each family's edits.
function setFamily(f, save = true) {
  if (f === family && $("#stations-body").children.length) return;
  if (save && $("#stations-body").children.length) userState[family] = { modes: readModes() };
  family = f; CLASS_DEFAULTS = USER_SETS[f].classes; MODE_DEFAULTS = USER_SETS[f].modes;
  buildUserTables();
  applyClasses(classesFor(f, studyBand())); applyModes(userState[f]?.modes);
  bdFill();
}
const clsInput = (k, f) => $(`#stations-body tr[data-k="${k}"] input[data-f="${f}"]`);
function readClasses() {
  return Object.entries(CLASS_DEFAULTS).map(([key, d]) => ({
    key, name: d.name,
    power_w: inMetric(clsInput(key, "power_w")) ?? d.power_w,
    gain_dbi: inMetric(clsInput(key, "gain_dbi")) ?? d.gain_dbi,
    height_m: inMetric(clsInput(key, "height_m")) ?? d.height_m,
    ...(d.indoor ? { indoor: true } : {}),
    ...(d.portable ? { portable: true } : {}),
    fixed: !!clsInput(key, "fixed")?.checked,
  }));
}
function applyClasses(list) {
  for (const [key, d] of Object.entries(CLASS_DEFAULTS)) {
    const c = (list || []).find((x) => x.key === key) || d;
    setMetric(clsInput(key, "power_w"), c.power_w ?? d.power_w);
    // the pre-TSB-88 defaults (handheld -2 dBi, mobile 2 dBi) give way to the TSB-88 ones
    const oldDefault = (d.portable && c.gain_dbi === -2) || (key === "mobile" && c.gain_dbi === 2);
    setMetric(clsInput(key, "gain_dbi"), (oldDefault ? d.gain_dbi : c.gain_dbi ?? d.gain_dbi) ?? (d.portable ? tsbGainDbi(num($("#m-freq").value, 146.52)) : null));
    setMetric(clsInput(key, "height_m"), c.height_m ?? d.height_m);
    if (clsInput(key, "fixed")) clsInput(key, "fixed").checked = c.fixed ?? !!d.fixed;
  }
}
// ---- station types per band: Settings keeps defaults for each band; a study starts from its band's
// and changing the study's band brings that band's values along. Built-in: typical radios per band.
const BAND_STATIONS = {
  "CB (11 m)": { handheld: { power_w: 4 }, indoor: { power_w: 4 }, mobile: { power_w: 4 }, base: { power_w: 4, gain_dbi: 2.15 } },
  "10 m": { mobile: { power_w: 100 }, base: { power_w: 100, gain_dbi: 2.15 } },
  "6 m": { mobile: { power_w: 100 }, base: { power_w: 100 } },
  "MURS": { handheld: { power_w: 2 }, indoor: { power_w: 2 }, mobile: { power_w: 2 }, base: { power_w: 2 } },
  "1.25 m": { mobile: { power_w: 25 }, base: { power_w: 25 } },
  "70 cm": { mobile: { power_w: 40 }, base: { power_w: 40, gain_dbi: 5 } },
  "GMRS / FRS": { mobile: { power_w: 50 }, base: { power_w: 50, gain_dbi: 5 } },
  "33 cm (900 MHz)": { handheld: { power_w: 3 }, indoor: { power_w: 3 }, mobile: { power_w: 30 }, base: { power_w: 30, gain_dbi: 6 } },
  "23 cm": { handheld: { power_w: 1 }, indoor: { power_w: 1 }, mobile: { power_w: 10 }, base: { power_w: 10, gain_dbi: 8 } },
};
const VOICE_BANDS = ["CB (11 m)", "10 m", "6 m", "2 m", "MURS", "1.25 m", "70 cm", "GMRS / FRS", "33 cm (900 MHz)", "23 cm", "Other"];
const DATA_BANDS = ["33 cm (900 MHz)", "23 cm", "2.4 GHz", "5.8 GHz", "Other"];
let bandDefs = {};          // saved per-band defaults: "voice|2 m" -> [classes]
let studyBandKey = null;    // the band whose defaults the study's table holds
const bandKey = (f) => { const b = TPL_BANDS.find(([lo, hi]) => f >= lo && f <= hi)?.[2]; return b && (family === "data" ? DATA_BANDS : VOICE_BANDS).includes(b) ? b : "Other"; };
const studyBand = () => bandKey(num($("#m-freq").value, 146.52));
// TSB-88 Table D 4 handheld antenna (mirrors lmr.py portable_gain_dbi): dBd at head level, body
// loss included, nearest table band outside them; returned in dBi
const PORTABLE_DBD = [[30, 50, -15], [136, 174, -10], [220, 222, -10], [380, 512, -6], [698, 960, -5]];
function tsbGainDbi(f) {
  const d = (r) => (f >= r[0] && f <= r[1] ? 0 : Math.min(Math.abs(Math.log(f / r[0])), Math.abs(Math.log(f / r[1]))));
  return PORTABLE_DBD.reduce((a, r) => (d(r) < d(a) ? r : a))[2] + 2.15;
}
function builtinClasses(f, band) {
  const over = f === "voice" ? BAND_STATIONS[band] || {} : {};
  const tb = TPL_BANDS.find((b) => b[2] === band), fq = tb ? (tb[0] + tb[1]) / 2 : num($("#m-freq").value, 146.52);
  // handhelds start with the band's TSB-88 antenna figure, shown in the box (blank still means TSB-88)
  return Object.entries(USER_SETS[f].classes).map(([key, d]) => ({ key, ...d, ...(d.portable && d.gain_dbi == null ? { gain_dbi: +tsbGainDbi(fq).toFixed(2) } : {}), ...(over[key] || {}) }));
}
const classesFor = (f, band) => bandDefs[`${f}|${band}`] || builtinClasses(f, band);
// After the frequency changes: a new band brings its defaults along.
function bandCheck(force = false) {
  const b = studyBand();
  if (!force && b === studyBandKey) return;
  studyBandKey = b;
  applyClasses(classesFor(family, b));
  $("#users-band").textContent = `· ${b === "Other" ? "general" : b} defaults`;
  if ($("#bd-band").options.length && !force) { $("#bd-band").value = b; bdFill(); }
}
// Settings → Station defaults by band
const bdInput = (k, f) => $(`#bd-body tr[data-k="${k}"] input[data-f="${f}"]`);
function bdFill() {
  const bands = family === "data" ? DATA_BANDS : VOICE_BANDS, cur = $("#bd-band").value;
  $("#bd-band").innerHTML = bands.map((b) => `<option>${esc(b)}</option>`).join("");
  $("#bd-band").value = bands.includes(cur) ? cur : studyBand();
  const list = classesFor(family, $("#bd-band").value);
  $("#bd-body").innerHTML = list.map((c) => `<tr data-k="${c.key}"><th>${esc(c.name)}</th>
    <td><input data-f="power_w" type="text" inputmode="decimal" data-u="pw" title="In the power unit chosen in Settings, or type the unit: 47 dBm, 50 W, 500 mW"></td><td><input data-f="gain_dbi" type="text" inputmode="decimal" data-u="gain" title="In the gain unit chosen in Settings, or type the unit: 2.15 dBi, 0 dBd"${c.portable ? ` placeholder="TSB-88"` : ""}></td>
    <td><input data-f="height_m" data-u="len" type="number" step="any"></td><td><input data-f="fixed" type="checkbox"></td></tr>`).join("");
  for (const c of list) {
    setMetric(bdInput(c.key, "power_w"), c.power_w); setMetric(bdInput(c.key, "gain_dbi"), c.gain_dbi);
    setMetric(bdInput(c.key, "height_m"), c.height_m); bdInput(c.key, "fixed").checked = !!c.fixed;
  }
}
function bdRead() {
  const band = $("#bd-band").value;
  return builtinClasses(family, band).map((d) => ({ ...d,
    power_w: inMetric(bdInput(d.key, "power_w")) ?? d.power_w, gain_dbi: inMetric(bdInput(d.key, "gain_dbi")) ?? (d.portable ? null : d.gain_dbi),
    height_m: inMetric(bdInput(d.key, "height_m")) ?? d.height_m, fixed: bdInput(d.key, "fixed").checked }));
}
$("#bd-band").addEventListener("change", bdFill);
$("#bd-body").addEventListener("change", () => {
  const band = $("#bd-band").value;
  bandDefs[`${family}|${band}`] = bdRead();
  if (band === studyBand()) { applyClasses(bandDefs[`${family}|${band}`]); staleCheck(); }
});
$("#bd-reset").onclick = () => {
  const band = $("#bd-band").value;
  delete bandDefs[`${family}|${band}`]; bdFill();
  if (band === studyBand()) { applyClasses(classesFor(family, band)); staleCheck(); }
};
// Coverage criteria: Settings holds the defaults, the Study tab this study's values
function criteriaFromDefaults() {
  $("#q-daq").value = $("#cd-daq").value; $("#q-target").value = $("#cd-target").value; $("#q-sigma").value = $("#cd-sigma").value;
  modeNeeds();
}
["#cd-daq", "#cd-target", "#cd-sigma"].forEach((id) => $(id).addEventListener("change", () => { criteriaFromDefaults(); staleCheck(); }));
$("#btn-band-defaults").onclick = () => { bandCheck(true); criteriaFromDefaults(); staleCheck(); };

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
    modeInput(d.key, "need").textContent = `${fmtU(m.required_dbm, "dBm")}`;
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
  if (b?.max) tip += ` Station powers are capped at ${fmtU(b.max, "W")} on this band.`;
  if (userChange) {
    for (const [key, d] of family === "voice" ? Object.entries(CLASS_DEFAULTS) : []) {
      const el = clsInput(key, "power_w");
      const cur = inMetric(el) ?? d.power_w, cap = b?.max ?? Infinity;
      // Untouched (still what the previous band set): take this band's default; edited: only cap it.
      setMetric(el, cur === Math.min(d.power_w, lastCap ?? Infinity) ? Math.min(d.power_w, cap) : Math.min(cur, cap));
    }
  }
  lastCap = b?.max || null;
  $("#band-tip").textContent = tip.trim();
  // everything else that quotes the study frequency
  if (typeof coordHint === "function") { coordHint(); envHint(); }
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
    rx: { height_m: inMetric($("#r-height")) ?? 1.524, gain_dbi: inMetric($("#r-gain")) ?? 0, loss_db: num($("#r-loss").value, 0),
      threshold_dbm: num($("#r-thr").value, -110) },
    radius_km: inMetric($("#s-radius")) ?? 40.234,
    auto_radius: autoRadius,
    def_radius_km: defRadiusKm(), def_res_m: num($("#def-res").value),   // Settings: where the sliders start
    unit_prefs: { len: units, ...U },
    map_defaults: { base: $("#def-base").value, places: $("#def-places").checked, other: $("#def-other").checked, grid: $("#def-grid").checked },
    tx: { ...tx },   // compared for "settings changed"; kept in this browser, not in saved defaults
    resolution_m: num($("#s-res").value), res_auto: num($("#s-res").value) == null,
    ground: $("#m-ground").value,
    classes: readClasses(),
    modes: readModes(),
    users: { ...userState, [family]: { classes: readClasses(), modes: readModes() } },
    band_defaults: bandDefs,
    criteria_defaults: { daq: +$("#cd-daq").value, rel_target: +$("#cd-target").value, loc_sigma_db: +$("#cd-sigma").value },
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
  const cd = s.criteria_defaults || { daq: m.daq, rel_target: m.rel_target, loc_sigma_db: m.loc_sigma_db };
  $("#cd-daq").value = String(cd.daq ?? 3); $("#cd-target").value = String(cd.rel_target ?? 0.9); $("#cd-sigma").value = String(cd.loc_sigma_db ?? 8);
  criteriaFromDefaults();
  modeNeeds();
  envHint(); coordHint();
  if (s.ground) $("#m-ground").value = s.ground;
  setMetric($("#r-height"), r.height_m ?? 1.524); setMetric($("#r-gain"), r.gain_dbi ?? 0); $("#r-loss").value = r.loss_db ?? 0; $("#r-thr").value = r.threshold_dbm ?? -110;
  // the Study sliders start from the Settings defaults (older saved settings: from the last values saved)
  const dRad = "def_radius_km" in s ? s.def_radius_km : s.auto_radius === false ? s.radius_km : null;
  const dRes = "def_res_m" in s ? s.def_res_m : s.res_auto ? null : s.resolution_m ?? 91.44;
  defsFill(dRad, dRes); applyDefaults();
  if (s.unit_prefs) { const { len, ...rest } = s.unit_prefs; setUnits(len === "metric" || len === "imperial" ? len : null, rest); }
  if (s.map_defaults) {
    const md = s.map_defaults;
    if (bases[md.base]) $("#def-base").value = md.base;
    if (!s.unit_prefs && (md.units === "imperial" || md.units === "metric")) setUnits(md.units);
    $("#def-places").checked = md.places !== false; $("#def-other").checked = md.other !== false; $("#def-grid").checked = !!md.grid;
    applyMapDefaults();
  }
  mBandSync();
  if (s.users) Object.assign(userState, s.users);
  else if (s.classes || s.modes) userState.voice = { classes: s.classes, modes: s.modes };
  bandDefs = s.band_defaults || {};
  if (!s.band_defaults)   // settings from before per-band defaults: the saved station types become this band's
    for (const f of ["voice", "data"]) if (userState[f]?.classes) {
      const fam = family; family = f; bandDefs[`${f}|${studyBand()}`] = userState[f].classes; family = fam;
    }
  family = null;   // rebuild for the saved study type
  setFamily(($("#s-type").value === "data") ? "data" : "voice", false);
  studyBandKey = null; bandCheck();
  applyModes(userState[family]?.modes);
  bandInfo(false);
  thrHint();
}
function thrHint() {
  const d = num($("#r-thr").value, -110);
  const uv = Math.sqrt(10 ** (d / 10) / 1000 * 50) * 1e6;
  $("#thr-hint").textContent = `${fmtU(d, "dBm")} = ${uv < 1 ? uv.toFixed(2) : uv.toFixed(1)} µV across 50 Ω (IARU S-meter: S9 = −93 dBm, 6 dB per S-unit; most FM radios' meters read differently)`;
}
$("#r-thr").addEventListener("input", thrHint);
let studySettings = null;
// What a study depends on (the Settings defaults don't count: they only set where sliders start).
const studyKey = () => { const { unit_prefs, def_radius_km, def_res_m, map_defaults, band_defaults, criteria_defaults, users, ...rest } = readSettings(); return JSON.stringify(rest); };
// Settings → Map defaults: base map and the three optional layers, applied when picked and at load.
function applyMapDefaults() {
  const b = bases[$("#def-base").value] || bases.Topographic;
  Object.values(bases).forEach((l) => l !== b && map.hasLayer(l) && l.remove());
  if (!map.hasLayer(b)) b.addTo(map);
  $("#def-places").checked ? placeNames.addTo(map) : placeNames.remove();
  $("#def-grid").checked ? (gridLayer.addTo(map), drawGrid()) : gridLayer.remove();
  setOtherPins($("#def-other").checked);
  layersCtl._update?.();
}
["#def-base", "#def-places", "#def-other", "#def-grid"].forEach((id) => $(id).addEventListener("change", applyMapDefaults));
$("#un-len").addEventListener("change", () => setUnits($("#un-len").value));
for (const k of ["pw", "gain", "coord", "datum"]) $(`#un-${k}`).addEventListener("change", (e) => setUnits(null, { [k]: e.target.value }));

// Settings → Study defaults: radius and resolution the Study sliders start from.
const DEF_RADII = () => (imp() ? [10, 15, 25, 35, 50, 75, 100, 150] : [15, 25, 40, 60, 80, 120, 160, 240]);
function defRadiusKm() {
  const v = num($("#def-radius").value);
  return v == null ? null : +(imp() ? v / MI : v).toFixed(3);
}
function defsFill(radiusKm, resM) {
  const u = imp() ? "mi" : "km", cur = radiusKm == null ? null : Math.round(imp() ? radiusKm * MI : radiusKm);
  const radii = DEF_RADII(); if (cur != null && !radii.includes(cur)) radii.push(cur), radii.sort((a, b) => a - b);
  $("#def-radius").innerHTML = `<option value="">Auto (size to the coverage)</option>` + radii.map((v) => `<option value="${v}">${v} ${u}</option>`).join("");
  $("#def-radius").value = cur == null ? "" : String(cur);
  $("#def-res").innerHTML = `<option value="">Auto (from the radius)</option>` + RES_STOPS.map((m) => `<option value="${m}">${resLabel(m)}</option>`).join("");
  const near = resM == null ? "" : String(RES_STOPS.reduce((b, x) => (Math.abs(x - resM) < Math.abs(b - resM) ? x : b)));
  $("#def-res").value = near;
}
function applyDefaults() {
  const r = defRadiusKm(), res = num($("#def-res").value);
  autoRadius = r == null;
  if (r != null) setMetric($("#s-radius"), r);
  $("#s-res").value = res ?? "";
  resPicks(); radiusPicks(); staleCheck();
}
$("#def-radius").addEventListener("change", applyDefaults);
$("#btn-use-defaults").onclick = applyDefaults;
// Next to the button: what the defaults are, so it's clear what it will do.
function defaultsNow() {
  const el = $("#defaults-now"); if (!el || !$("#def-radius").options.length) return;
  el.textContent = `Defaults: radius ${$("#def-radius").selectedOptions[0]?.text.replace(/ \(.*/, "")} · resolution ${$("#def-res").selectedOptions[0]?.text.replace(/ \(.*/, "")}`;
}
$("#def-res").addEventListener("change", applyDefaults);
// Studies live in the server's memory: a restart or update drops them. The rings and results are
// still in the page, but the map image and hover readout are gone, so say so and offer the re-run.
function studyGone() {
  if (!study || study.gone) return;
  study.gone = true;
  overlay?.remove(); overlay = null;
  $("#legend").innerHTML = "";
  for (const b of ["#btn-run", "#btn-run2"]) { $(b).classList.add("stale"); $(b).title = "The server no longer has this study: run it again"; }
  $("#stale-note").textContent = "The server was restarted, so this study's map is gone. Run it again.";
  status("This study is no longer on the server (PropMap was restarted or updated; studies are kept in memory). Click ▶ Run coverage to redo it.", "err", 0);
}
function staleCheck() {
  bandCheck();
  if (study?.gone) return;
  const stale = study && studySettings && studyKey() !== studySettings;
  $("#stale-note").textContent = "";
  $("#btn-run2").textContent = study ? "▶ Re-run coverage" : "▶ Run coverage";
  for (const b of ["#btn-run", "#btn-run2"]) {
    $(b).classList.toggle("stale", !!stale);
    $(b).title = stale ? "Settings changed since this study: run it again to see them" : "";
  }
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
  $("#c-hint").textContent = `Band default at ${mhz4(f)} MHz: ${ds} / ${di} dBµV/m, from ${basis}. Using ${svc} dBµV/m ≈ ${fmtU(k(svc), "dBm")} (service, 50% of the time) and ${itf} dBµV/m ≈ ${fmtU(k(itf), "dBm")} (interference, 10% of the time) into a 0 dBi antenna. ` +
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
    `cov:${st.model.study_type}:${st.auto_radius ? "auto" : Math.round(st.radius_km)}:${st.resolution_m ?? "auto"}:${on.length}`, ...(() => { const e = studyEstimate(on.length); return e?.t != null ? [e.t] : [null, e?.hi ?? null]; })());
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
    studySettings = studyKey(); staleCheck();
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
  showOverlay(); showTab("display");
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

let overlayTries = 0;
async function showOverlay() {
  if (!study) return;
  if (study.gone) return studyGone();
  if ($("#cmp-with").value) return showCompare();
  $("#cmp-hint").textContent = CMP_HINT;
  const q = displayQuery();
  const url = `/api/coverage/${study.id}.png?${q}`;
  overlayTries = 0;
  if (overlay) overlay.setUrl(url);
  else {
    overlay = L.imageOverlay(url, study.bounds, { opacity: +$("#d-opacity").value, interactive: false, pane: "coverage" }).addTo(map);
    // A failed map image (server restarting, network blip): try again a few times before giving up.
    overlay.on("error", () => {
      if (++overlayTries > 6 || !overlay) return status("Couldn't load the coverage map from the server: change a display setting to try again", "err", 8000);
      const u = overlay._url; setTimeout(() => overlay && overlay._url === u && overlay.setUrl(u + (u.includes("&_r=") ? "" : "&_r=") + overlayTries), 2000);
    });
  }
  overlay.setBounds(L.latLngBounds(study.bounds));
  for (let i = 0; ; i++) {
    try { renderLegend(await api("GET", `/api/coverage/${study.id}/legend?${q}`)); break; }
    catch (err) {
      if (/404/.test(err.status) || i >= 6) { status(err.message, "err", 5000); break; }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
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
  if (edge(km)) return `${(bold ? fmtDist : fmtDist1)(study.radius_km, 0)}+`;
  return bold ? `<b>${fmtDist(km, 1)}</b>` : fmtDist1(km, 1);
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
  el.innerHTML = `<table class="matrix"><thead><tr><th></th>${study.classes.map((c) => `<th title="${fmtU(c.power_w, "W")} · ${fmtU(c.gain_dbi, "dBi")} · ${esc(fmtLen(c.height_m))}">${esc(c.name)}</th>`).join("")}</tr></thead><tbody>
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
// After a study: one layer per line, all off to start; a line you've switched on or off stays that
// way for the next study.
function drawRings() {
  dropRingLines();
  if (!study?.matrix?.length || study.gone) return;
  ringsQuiet = true;
  for (const [ck, mk] of ringPairs()) {
    const c = study.classes.find((k) => k.key === ck), m = modeOf(mk), color = ringColor(ck, mk);
    for (const [kind, kname] of KINDS) {
      const l = { ck, mk, kind, color, group: L.layerGroup(), loaded: false, label: `${c.name} · ${m.name} · ${kname.toLowerCase()}` };
      ringLines.push(l);
      layersCtl.addOverlay(l.group, `<span class="ring-li" style="--c:${color}"><i class="${kind}"></i>${esc(l.label)}</span>`);
      const want = ringWanted.get(lineKey(l)) === true;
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
    <div class="meta">${fmtU(c.power_w, "W")} · ${fmtU(c.gain_dbi, "dBi")} · ${fmtLen(c.height_m)} · needs ${fmtU(m.required_dbm, "dBm")} ${esc(DIR_TEXT[m.direction])}</div>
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
// Ground elevation after the grid square, once the pointer rests a moment (cached per ~10 m spot)
let elevTimer, elevSeq = 0, hoverHead = "", hoverElev = "", hoverLines = [];
const elevCache = new Map();
const hoverRender = () => { $("#readout").textContent = [hoverHead + hoverElev, ...hoverLines].join("\n"); if (hoverPt) placeReadout(...hoverPt); };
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
  const head = `${coordText(ll.lat, ll.lng)} · ${maidenhead(ll.lat, ll.lng, 8)}`;
  hoverPt = [x, y];
  ro.style.display = "block";
  const ek = `${ll.lat.toFixed(4)},${ll.lng.toFixed(4)}`;
  hoverHead = head; hoverLines = [];   // levels are added below once they arrive
  hoverElev = elevCache.has(ek) ? elevCache.get(ek) : "";
  hoverRender();
  clearTimeout(elevTimer);
  if (!elevCache.has(ek)) {
    const eseq = ++elevSeq;
    elevTimer = setTimeout(async () => {
      try {
        const r = await api("GET", `/api/elevation?lat=${ll.lat.toFixed(5)}&lon=${ll.lng.toFixed(5)}`);
        const t = r?.elevation_m != null ? ` · ${fmtLen(r.elevation_m)} ASL` : "";
        if (elevCache.size > 2000) elevCache.clear();
        elevCache.set(ek, t);
        if (eseq === elevSeq && ro.style.display !== "none") { hoverElev = t; hoverRender(); }
      } catch { /* terrain unavailable: leave it off */ }
    }, 250);
  }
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
      hoverLines = lines; hoverRender();
    } catch {}
  }, 60);
}
function hideReadout() { clearTimeout(hoverTimer); clearTimeout(elevTimer); elevSeq++; hoverAbort?.abort(); $("#readout").style.display = "none"; }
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
  return `<tr><td class="k">${label}</td><td>${fmtU(b.dbm, "dBm")} · ${b.s} · <span class="${b.margin_db >= 0 ? "ok" : "bad"}">${b.margin_db >= 0 ? "+" : ""}${fmtU(b.margin_db, "dB")}</span></td></tr>`;
}
function profileStats() {
  const d = pf.data;
  const fz = d.worst_fresnel;
  const clr = d.obstructed ? `<span class="bad">Obstructed</span>` : fz != null && fz < 0.6 ? `<span class="bad">Fresnel ${Math.round(fz * 100)}%</span>` : `<span class="ok">Clear (${fz == null ? "—" : Math.round(fz * 100) + "%"} F1)</span>`;
  $("#pf-stats").innerHTML = `<table>
    <tr><td class="k">Distance</td><td>${fmtDist(d.distance_km, 1)}</td></tr>
    <tr><td class="k">Azimuth A→B / B→A</td><td>${d.az_ab}° / ${d.az_ba}°</td></tr>
    <tr><td class="k">Elevation angle A→B</td><td>${d.elev_angle_ab}°</td></tr>
    <tr><td class="k">Ground A / B</td><td>${fmtLen(d.ground_a)} / ${fmtLen(d.ground_b)}</td></tr>
    <tr><td class="k">Path</td><td>${clr}</td></tr>
    <tr><td class="k">Worst clearance at</td><td>${fmtDist(d.worst_at_km, 1)}</td></tr>
    <tr><td class="k">Frequency</td><td>${mhz4(d.freq_mhz)} MHz</td></tr>
    <tr><td class="k">Free-space loss</td><td>${fmtU(d.fspl_db, "dB")}</td></tr>
    <tr><td class="k">ITM path loss</td><td><b>${fmtU(d.loss_db, "dB")}</b></td></tr>
    <tr><td class="k">Excess over free space</td><td>${fmtU(d.excess_db, "dB")}</td></tr>
    ${d.clutter_a_db || d.clutter_b_db ? `<tr><td class="k">Trees / buildings A / B</td><td>${d.clutter_a_db} / ${fmtU(d.clutter_b_db, "dB")}</td></tr>` : ""}
    ${d.noise_db ? `<tr><td class="k">Local noise penalty</td><td>+${fmtU(d.noise_db, "dB")}</td></tr>` : ""}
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
    const losses = readClasses().map((c, i) => `${c.name} ${fmtU(cl.loss_db[i] ?? 0, "dB")}`).join(", ");
    const bl = readClasses().some((c) => c.indoor) ? (await api("GET", `/api/coord-levels?f=${f}`)).building_loss_db : null;
    $("#env-hint").textContent = ($("#m-clutter").value === "none" ? "Terrain only: trees and buildings are not counted. " :
      `Loss through ${cl.label.toLowerCase()} clutter (about ${fmtLen(cl.height_m)} tall) at ${mhz4(f)} MHz: ${losses}. `) +
      (bl != null ? `Indoors adds about ${fmtU(bl, "dB")} of building loss (ITU-R P.2109, typical older building). ` : "") +
      (nz.penalty_db ? `Local noise means every mode needs ${fmtU(nz.penalty_db, "dB")} more signal.` : "No extra noise allowance.");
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
  // the report starts with the coverage outlines that are on here
  const rings = ringLines.filter((l) => map.hasLayer(l.group)).map(lineKey).join(",");
  // ... and the base map and place names in use here
  const base = Object.keys(bases).find((k) => map.hasLayer(bases[k])) || "Topographic";
  const q = new URLSearchParams({ id: study.id, mode: $("#d-mode").value, units, base, places: map.hasLayer(placeNames) ? "1" : "0", ...(rings ? { rings } : {}) });
  window.open(`/report?${q}`, "_blank");
};

// ---------------------------------------------------------------- link planner
function linkSets() {
  const groups = [...new Set(sites.map((s) => s.group || "Ungrouped"))];
  const cur = $("#lk-set").value;
  $("#lk-set").innerHTML = `<option value="pair">Two locations (point to point)</option><option value="tx">Study sites (${sites.filter(isTx).length})</option><option value="all">All locations (${sites.length})</option>` +
    groups.map((g) => `<option value="g:${esc(g)}">Group: ${esc(g)} (${sites.filter((s) => (s.group || "Ungrouped") === g).length})</option>`).join("");
  if (cur) $("#lk-set").value = cur;
  // nothing picked until you choose (a location that no longer exists falls back to the prompt)
  const opts = `<option value="">— pick a location —</option>` +
    [...sites].sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
  for (const id of ["#lk-a", "#lk-b"]) { const v = $(id).value; $(id).innerHTML = opts; $(id).value = v || ""; if ($(id).value !== (v || "")) $(id).value = ""; }
  lkPairSync();
  $("#lk-assume").innerHTML = linksAssume();
  $("#lk-mode").innerHTML = readModes().map((m) => `<option value="${m.key}">${esc(m.name)} (needs ${fmtU(m.required_dbm, "dBm")})</option>`).join("");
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
  return `Study tab radio = ${r ? esc(r.name) : "the Study tab's transmitter"} (${fmtMHz(e.freq_mhz)} · ${fmtU(e.power_w, "W")}). ` +
    `Antenna heights come from each location. Each direction is worked out at the transmitting radio's frequency.`;
}
function renderLinkRadios() {
  const list = linkSetSites().slice(0, 40);
  const mine = radios.filter((r) => !r.template), tpl = radios.filter((r) => r.template);
  const opt = (r) => `<option value="${esc(r.id)}">${esc(r.name)} · ${mhz4(r.freq_mhz)} · ${fmtU(r.power_w, "W")}</option>`;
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
    const row = (from, to, dbm, mg) => `<tr><td>${esc(from)} → ${esc(to)}</td><td>${dbm == null ? "no TX power" : `${fmtU(dbm, "dBm")}`}</td>
      <td style="background:${marginColor(mg)}">${mg == null ? "—" : `${mg >= 0 ? "+" : ""}${fmtU(mg, "dB")}`}</td></tr>`;
    const worst = Math.min(l.ab_margin ?? Infinity, l.ba_margin ?? Infinity);
    const verdict = !isFinite(worst) ? "" : worst >= 20 ? "Solid link." : worst >= 10 ? "Good link." : worst >= 0 ? "Works, but may fade." : "Won't work reliably.";
    $("#lk-pair").innerHTML = `<div class="cls on"><div class="cls-h"><b>${esc(a.name)} ↔ ${esc(b.name)}</b></div>
      <div class="meta">${fmtDist(l.distance_km, 1)} · path loss ${fmtU(l.loss_db, "dB")} · ${esc(l.path)} path · ${esc(m.name)} needs ${fmtU(d.need_dbm, "dBm")}</div>
      ${[[a, ea], [b, eb]].map(([x, e]) => `<div class="meta"><b>${esc(x.name)}</b>: ${esc(e.radio)} · ${fmtMHz(e.freq_mhz)} · ${fmtU(e.power_w, "W")} · ${fmtU(e.gain_dbi, "dBi")} · ${fmtU(e.loss_db, "dB")} loss · ${fmtLen(e.height_m)} antenna</div>`).join("")}
      ${Math.abs(ea.freq_mhz - eb.freq_mhz) > 0.1 * Math.min(ea.freq_mhz, eb.freq_mhz) ? `<div class="meta bad">The two radios are on different bands: each direction is worked out at its transmitter's frequency, but they couldn't talk to each other.</div>` : ""}
      <table class="bydist"><thead><tr><th>Direction</th><th>Received</th><th>Margin</th></tr></thead><tbody>
      ${row(a.name, b.name, l.ab_dbm, l.ab_margin)}${row(b.name, a.name, l.ba_dbm, l.ba_margin)}</tbody></table>
      <div style="margin-top:4px"><b>${verdict}</b></div>
      <div class="row gap" style="margin-top:6px"><button class="secondary small" id="lk-pf">Show path profile</button></div></div>`;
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
  $("#lk-sub").innerHTML = `Row transmits, column receives. Cell = fade margin over ${fmtU(d.need_dbm, "dBm")}${d.noise_db ? ` (incl. +${fmtU(d.noise_db, "dB")} noise)` : ""}.<br>${d.assume}`;
  $("#lk-table").innerHTML = `<table class="links"><thead><tr><th></th>${d.sites.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr></thead><tbody>
    ${d.sites.map((a, i) => `<tr><th>${esc(a.name)}</th>${d.sites.map((b, j) => {
      if (i === j) return `<td class="self"></td>`;
      const c = cell[`${i},${j}`];
      if (!c) return `<td class="self">—</td>`;
      const t = `${a.name} (${d.list[i].radio}) → ${b.name} (${d.list[j].radio})\n${fmtDist(c.l.distance_km, 1)} · loss ${fmtU(c.l.loss_db, "dB")} · ${c.l.path} path` + (c.dbm != null ? `\nreceived ${fmtU(c.dbm, "dBm")}` : "\n(no TX power set)");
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
// Clear the map without reloading: what a refresh would drop, and nothing saved.
$("#btn-clear").onclick = () => {
  if (tool) setTool(null);
  clearStudy(); clearProfilePoints(); clearSpots(); searchLayer.clearLayers();
  $("#drawer").hidden = true; $("#links-drawer").hidden = true;
  map.closePopup();
  status("Map cleared", "", 1500);
};
$("#spot-form").onsubmit = async (e) => {
  e.preventDefault();
  const r = radios.find((x) => x.id === $("#sp-radio").value);
  const st = readSettings();
  const station = r ? { power_w: r.power_w, gain_dbi: r.gain_dbi, loss_db: r.loss_db, freq_mhz: r.freq_mhz }
    : { power_w: inMetric($("#sp-power")) ?? 50, gain_dbi: inMetric($("#sp-gain")) ?? 0, loss_db: 0 };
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
      d.innerHTML = `<b>#${c.rank}</b> · covers ${fmtArea(c.area_km2)} (${Math.round(c.share * 100)}%)<br>Ground ${both(c.ground_m)} ASL<br>${coordText(c.lat, c.lon)} · ${maidenhead(c.lat, c.lon)}
        <div class="popup-actions"><button data-a="pin">＋ Pin here</button></div>`;
      d.querySelector('[data-a="pin"]').onclick = () => { m.closePopup(); openEditor({ lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6), name: `Candidate #${c.rank}`, height_m: station.height_m }); };
      return d;
    });
    return `<tr data-i="${i}"><td><b>#${c.rank}</b></td><td>${fmtArea(c.area_km2)}</td><td>${Math.round(c.share * 100)}%</td><td>${c.margin_db >= 0 ? "+" : ""}${fmtU(c.margin_db, "dB")}</td><td>${fmtLen(c.ground_m)}</td></tr>`;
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
    ? (study?.auto_radius ? `Auto: to where coverage ends (last study ${fmtDist1(study.radius_km, 0)})` : "Auto: to where coverage ends")
    : `${r.value} ${u} (${imp() ? Math.round(r.value / MI) + " km" : Math.round(r.value * MI) + " mi"})`;
}
// Resolution: same pattern as the radius. Auto picks the cell size from the radius (and the
// server's cell limit); the slider has five fixed cell sizes.
// cell sizes: 100, 150, 200, 300, 500, 750, 1000 ft and ¼ mi (each step is about 1.5–2× the cells of the next)
const RES_STOPS = [30.48, 45.72, 60.96, 91.44, 152.4, 228.6, 304.8, 402.336];
// resLabel: both systems (reading, menus); resTick: the chosen one only, for the slider's tick marks
const resMet = (m) => (m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10);   // round metric names: 45, 60, 150, 230 m
const resFt = (m) => Math.round((m * FT) / 5) * 5;
const resTick = (m) => (m > 400 ? (imp() ? "¼ mi" : "400 m") : imp() ? `${resFt(m)} ft` : `${resMet(m)} m`);
const resLabel = (m) => (m > 400 ? (imp() ? "¼ mi (400 m)" : "400 m (¼ mi)") : imp() ? `${resFt(m)} ft (${resMet(m)} m)` : `${resMet(m)} m (${resFt(m)} ft)`);
defsFill(null, 91.44);   // built-in defaults (auto radius, 300 ft) until saved settings load
// The server caps cells per study (PROPMAP_MAX_CELLS), so the finest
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
// With the automatic radius the size isn't known until the reach probe runs, so the estimate
// uses the last auto-sized study of the same site(s) when there is one ({ t }); otherwise a range
// ({ lo, hi }): a small study up to the farthest the probe looks, capped by the cell limit.
const probeLimitKm = (f) => (f < 100 ? 300 : f < 500 ? 240 : f < 1500 ? 160 : 100);
function studyEstimate(nsites) {
  if (!secPerMcell) return null;
  const want = num($("#s-res").value), n = Math.max(1, nsites);
  const time = (km) => {
    const cells = want == null ? autoCells : Math.min(maxCells, ((2 * km * 1000) / want) ** 2);
    return 1.12 * (2 + secPerMcell * (cells / 1e6) * n + (autoRadius ? 4 : 0));   // +12%: runs tend to go a bit long
  };
  if (!autoRadius) return { t: time(radiusKm() || radiusForRes(want || 60)) };
  const cap = want == null ? Infinity : radiusForRes(want);
  const same = study?.auto_radius && (study.sites || []).map((s) => s.id).sort().join() === [...studyIds].sort().join();
  if (same) {
    const r = Math.max(8, study.auto_radius.reach_km * 1.1), u = imp() ? 5 * 1.609344 : 5;
    return { t: time(Math.min(cap, Math.ceil(r / u) * u, study.auto_radius.probe_km)) };
  }
  const hi = Math.min(cap, probeLimitKm(num($("#m-freq").value, 146.52)));
  return { lo: time(Math.min(hi, 16)), hi: time(hi) };
}
const radiusKm = () => { const r = num($("#s-radius").value); return r == null ? null : (imp() ? r / MI : r); };
const finestRes = (km) => (maxCells && km ? (2 * km * 1000) / Math.sqrt(maxCells) : 0);
const radiusForRes = (m) => (maxCells ? (m * Math.sqrt(maxCells)) / 2000 : 0);
function resNote() {
  const el = $("#s-res-note"); if (!el) return;
  const want = num($("#s-res").value);
  const n = Math.max(1, sites.filter(isTx).length), est = studyEstimate(n);
  const time = !est ? "" : est.t != null ? ` About ${mmss(est.t)} to compute${n > 1 ? ` (${n} sites)` : ""}.`
    : Math.round(est.hi) - Math.round(est.lo) < 5 ? ` About ${mmss(est.hi)} to compute${n > 1 ? ` (${n} sites)` : ""}.`
    : ` About ${mmss(est.lo)}–${mmss(est.hi)} to compute${n > 1 ? ` (${n} sites)` : ""}, depending on how far the coverage reaches (run once and it knows).`;
  if (!maxCells) { el.textContent = time.trim(); return; }
  if (want == null) { el.textContent = `Auto: about ${Math.round(Math.sqrt(autoCells))} × ${Math.round(Math.sqrt(autoCells))} cells, whatever the radius.${time}`; return; }
  const cap = maxRadiusUser(), u = imp() ? "mi" : "km";
  el.textContent = `${resTick(want)} cells: radius up to ${cap} ${u} on this server (${maxCells.toLocaleString()} cells a study)${autoRadius ? "; the automatic radius stops there" : ""}.${time}`;
}
function resPicks() {
  const v = num($("#s-res").value), auto = v == null;
  const i = auto ? 3 : RES_STOPS.reduce((b, x, k) => (Math.abs(x - v) < Math.abs(RES_STOPS[b] - v) ? k : b), 0);
  $("#s-res-range").value = i;
  // eight ticks don't fit with units on each: the unit goes on the first (and ¼ mi says its own)
  const n = RES_STOPS.length - 1;
  $("#s-res-ticks").innerHTML = RES_STOPS.map((m, k) => `<span style="left:${(k / n) * 100}%">${k === 0 || m > 400 ? resTick(m) : resTick(m).replace(/ (ft|m)$/, "")}</span>`).join("");
  $("#s-res-auto").classList.toggle("on", auto);
  $("#res-field").classList.toggle("auto", auto);
  $("#s-res-val").textContent = auto ? (study ? `Auto: from the radius (last study ${fmtLen1(study.resolution_m)})` : "Auto: from the radius") : resLabel(RES_STOPS[i]);
  defaultsNow();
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
  const head = bands.map(([a, b]) => `<th>${a < 0.01 ? "0" : fmtDist1(a, 0).replace(/ \S+$/, "")}–${fmtDist1(b, 0)}</th>`).join("");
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
        <button class="secondary small" id="btn-widen">Re-run with Auto radius</button></div>` : "";
  if (atEdge) $("#btn-widen").onclick = () => { autoRadius = true; radiusPicks(); runCoverage(); };
}
function renderCoord() {
  const el = $("#coord-sum"), c = study?.coord;
  if (!c) { el.innerHTML = ""; return; }
  el.innerHTML = `<h3>Coordination contours</h3><table class="bydist"><thead><tr><th>Contour</th><th>Level</th><th>Area</th><th>Typical</th><th>Farthest</th></tr></thead><tbody>
    ${c.contours.map((k) => `<tr><td>${esc(k.label)}</td><td>${k.dbu} dBµV/m<br><span class="meta">${fmtU(k.dbm_0dbi, "dBm")}</span></td><td>${fmtArea(k.area_km2)}</td>
      <td>${fmtDist1(k.typical_km, 0)}</td><td>${k.edge ? `${fmtDist1(study.radius_km, 0)}+` : fmtDist1(k.far_km, 0)}</td></tr>`).join("")}</tbody></table>
    <p class="hint" style="margin:4px 0 0">Receive antenna 0 dBi at ${fmtLen(c.height_m)}. Typical = median distance of the area inside the contour; farthest = 98th percentile.
    ${c.contours.some((k) => k.edge) ? "<b>The interference contour reaches the study edge: re-run with a larger radius for coordination.</b>" : ""}
    <a href="#" id="coord-show">Show on map</a></p>`;
  $("#coord-show").onclick = (e) => { e.preventDefault(); $("#d-mode").value = "coord"; showOverlay(); };
}

// ---------------------------------------------------------------- boot
(async () => {
  unitLabels();
  $("#m-clutter").value = "suburban"; $("#m-noise").value = "rural";
  setMetric($("#s-radius"), 40.234); setMetric($("#r-height"), 1.524); bandCheck(true); bdFill(); applyModes(null);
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
document.querySelectorAll("#save-dialog, #pw-dialog, #email-dialog, #users-dialog").forEach((m) =>
  m.addEventListener("mousedown", (e) => { if (e.target === m) m.hidden = true; }));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll("#save-dialog, #pw-dialog, #email-dialog, #users-dialog").forEach((m) => (m.hidden = true)); });

api("GET", "/api/me").then((u) => {
  meUser = u;
  $("#user-name").textContent = u.acting_by ? `as ${u.username}` : u.username;
  $("#menu-users").hidden = !u.admin || !!u.acting_by;
  $("#menu-act-stop").hidden = !u.acting_by;
  if (u.acting_by) {
    $("#btn-user").classList.add("acting");
    $("#btn-user").title = `${u.acting_by.username}, acting as ${u.username}: everything you do is saved as theirs. Back to my account is in this menu.`;
  }
  $("#pw-user").value = u.username;
}).catch(() => {});
async function stopActing() {
  try { await api("POST", "/api/act/stop"); location.reload(); } catch (err) { status(err.message, "err", 5000); }
}
$("#btn-user").onclick = (e) => {
  e.stopPropagation();
  const pop = $("#user-pop"); pop.hidden = !pop.hidden;
  $("#btn-user").setAttribute("aria-expanded", String(!pop.hidden));
};
document.addEventListener("click", (e) => { if (!e.target.closest(".user-menu")) $("#user-pop").hidden = true; });
$("#user-pop").addEventListener("click", async (e) => {
  const a = e.target.dataset.a; if (!a) return;
  $("#user-pop").hidden = true;
  if (a === "act-stop") stopActing();
  else if (a === "logout") { await fetch("/api/logout", { method: "POST" }); location.replace("/"); }
  else if (a === "email") {
    $("#em-addr").value = meUser?.email || ""; $("#em-name").value = meUser?.name || ""; $("#em-call").value = meUser?.callsign || "";
    $("#em-err").textContent = ""; modalOpen("#email-dialog");
  }
  else if (a === "password") { ["#pw-cur", "#pw-new", "#pw-new2"].forEach((s) => ($(s).value = "")); $("#pw-err").textContent = ""; modalOpen("#pw-dialog"); }
  else if (a === "users") { await loadUsers(); $("#user-edit").hidden = true; modalOpen("#users-dialog"); }
  else if (a === "saved") { showTab("study"); await loadSaved(); $("#saved-box").scrollIntoView({ block: "start" }); }
});
$("#email-dialog form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    meUser = await api("PUT", "/api/me/profile", { name: $("#em-name").value, callsign: $("#em-call").value, email: $("#em-addr").value.trim() });
    $("#email-dialog").hidden = true; status("Profile saved", "", 2500);
  } catch (err) { $("#em-err").textContent = err.message; }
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
    <td>${u.callsign ? `<b>${esc(u.callsign)}</b> ` : ""}${esc(u.name || (u.callsign ? "" : "—"))}</td><td class="meta em">${esc(u.email || "—")}</td><td>${({ admin: "Administrator", manager: "Site Manager", power: "Power User" })[u.role] || "User"}${u.disabled ? " · disabled" : ""}</td><td>${esc(when(u.last_login))}</td>
    <td>${u.id === meUser?.id || u.disabled ? "" : `<button type="button" class="warn small" data-a="act" title="Use PropMap as ${esc(u.username)}: set up their locations, settings and studies">Impersonate</button> `}<button type="button" class="secondary small" data-a="edit">Edit</button>${u.id === meUser?.id ? "" : ` <button type="button" class="small danger" data-a="del">Delete</button>`}</td></tr>`).join("");
}
function editUser(u) {
  editingUser = u;
  $("#ue-title").textContent = u ? `Edit ${u.username}` : "New user";
  $("#ue-name").value = u?.username || "";
  $("#ue-pw").value = "";
  $("#ue-pw-label").textContent = u ? "New password (leave blank to keep the current one)" : "Password (at least 8 characters)";
  $("#ue-email").value = u?.email || ""; $("#ue-fullname").value = u?.name || ""; $("#ue-call").value = u?.callsign || "";
  $("#ue-role").value = u?.role || "user"; $("#ue-disabled").checked = !!u?.disabled;
  $("#ue-disabled").disabled = u?.id === meUser?.id;
  $("#ue-err").textContent = "";
  $("#user-edit").hidden = false; $("#ue-name").focus();
}
$("#users-add").onclick = () => editUser(null);
$("#ue-cancel").onclick = () => ($("#user-edit").hidden = true);
$("#ue-save").onclick = async () => {
  const body = { username: $("#ue-name").value.trim(), email: $("#ue-email").value.trim(), name: $("#ue-fullname").value, callsign: $("#ue-call").value, role: $("#ue-role").value, disabled: $("#ue-disabled").checked };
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
  else if (b.dataset.a === "act") {
    try { await api("POST", `/api/users/${u.id}/act`); location.reload(); } catch (err) { status(err.message, "err", 5000); }
  }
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
    <div class="nm"><b title="${esc(d.name)}">${esc(d.name)}</b><span>${esc([(d.sites || []).join(", "), d.freq_mhz ? mhz4(d.freq_mhz) + " MHz" : "", d.radius_km ? fmtDist1(d.radius_km, 0) : "", new Date(d.created * 1000).toLocaleDateString()].filter(Boolean).join(" · "))}</span></div>
    <button type="button" data-a="open" class="primary">Open</button><button class="secondary" type="button" data-a="ren">Rename</button><button type="button" data-a="del" class="danger">Delete</button></li>`).join("") + "</ul>";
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
// the browser's last choice until the account's settings load (HTML boxes start in W / dBi)
try { const p = JSON.parse(localStorage.getItem("propmap.unitprefs") || "{}"); setUnits(null, p); } catch { /* none saved */ }
unitLabels();
// Sidebar hints: a hint paragraph becomes a "?" beside its heading; hover, focus or tap it to read.
// Static hints move into the button; live ones (LIVE_HINTS, rewritten as you work) stay hidden in
// place and the tooltip shows their current text, the "?" hiding while they're empty. Hints with
// no heading before them, and other id'd ones (prompts, "Comparing…"), stay inline.
const LIVE_HINTS = ["band-tip", "env-hint", "data-hint", "c-hint", "thr-hint", "lk-assume", "lk-hint", "mode-hint"];
(function helpIcons() {
  const tip = document.createElement("div"); tip.id = "help-tip"; tip.hidden = true; document.body.append(tip);
  let pinned = null;
  // one "?" per heading; its text is every hint gathered under that heading (live ones read fresh)
  const text = (b) => b._parts.map((x) => (typeof x === "string" ? x : x.hidden ? "" : x.innerHTML.trim())).filter(Boolean).join("<br><br>");
  const show = (b) => {
    tip.innerHTML = text(b); tip.hidden = false;
    const r = b.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
    tip.style.width = w + "px";
    tip.style.left = Math.max(8, Math.min(r.left - 12, innerWidth - w - 8)) + "px";
    const below = r.bottom + 6, h = tip.offsetHeight;
    tip.style.top = (below + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : below) + "px";
  };
  const hide = () => { if (!pinned) tip.hidden = true; };
  const sync = (b) => { b.hidden = !text(b); if (pinned === b) show(b); };
  const sel = "#panel p.hint:not([id]):not([hidden])," + LIVE_HINTS.map((id) => `#${id}`).join(",");
  for (const p of document.querySelectorAll(sel)) {
    let el = p, head = null;
    for (let up = 0; up < 3 && !head && el && el.id !== "panel"; up++, el = el.parentElement) {
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (/^H[34]$/.test(s.tagName)) { head = s; break; }
    }
    // data-help="#control": the "?" goes after that control's label text instead
    const lab = p.dataset.help && document.querySelector(p.dataset.help)?.closest("label");
    if (lab) head = lab;
    if (!head) continue;
    let b = head.querySelector(":scope > button.help");
    if (!b) {
      b = document.createElement("button");
      b.type = "button"; b.className = "help"; b.textContent = "?"; b.setAttribute("aria-label", "Help: " + head.textContent.trim());
      b._parts = [];
      // a heading laid out as a row (title · space · buttons): the "?" goes right after the title text
      const flex = head.querySelector(":scope > .flex");
      lab ? lab.firstChild.after(b) : flex ? head.insertBefore(b, flex) : head.append(b);
      b.addEventListener("mouseenter", () => show(b));
      b.addEventListener("mouseleave", hide);
      b.addEventListener("focus", () => show(b));
      b.addEventListener("blur", () => { pinned = null; hide(); });
      b.addEventListener("click", (e) => { e.stopPropagation(); pinned = pinned === b ? null : b; pinned ? show(b) : (tip.hidden = true); });
    }
    if (p.id) {
      b._parts.push(p); p.classList.add("hint-src");
      new MutationObserver(() => sync(b)).observe(p, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    } else { b._parts.push(p.innerHTML); p.remove(); }
    sync(b);
  }
  document.addEventListener("click", (e) => { if (!tip.contains(e.target) && !e.target.closest?.("button.help")) { pinned = null; tip.hidden = true; } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { pinned = null; tip.hidden = true; } });
})();
