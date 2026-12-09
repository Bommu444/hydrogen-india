const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const KINDS = ["stations","vehicles","plants","mobility","industrial","schemes","awareness"];
const COLORS = { operational: "#0b8f6a", planned: "#c98a00", plant: "#4a5bd6" };
const settingLabel = { highway: "Highway", city: "City", industrial: "Industrial or R&D site" };
const statusLabel = (s) => (s === "operational" ? "Operational" : "Planned or funded");

const map = L.map("leaflet").setView([22.5, 79], 5);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
const stationLayer = L.layerGroup().addTo(map);
const plantLayer = L.layerGroup();
const corrLayer = L.layerGroup().addTo(map);
const D = {};

const card = (title, badges, text) =>
  `<article class="card"><h4>${esc(title)}</h4>${badges ? `<div>${badges}</div>` : ""}<p>${esc(text)}</p></article>`;
const badge = (t, cls = "") => (t ? `<span class="badge ${cls}">${esc(t)}</span>` : "");

/* ---- locator ---- */
function filteredStations() {
  const st = $("f-status").value, se = $("f-setting").value, sa = $("f-state").value;
  return D.stations.filter((s) => (st === "all" || s.status === st) && (se === "all" || s.setting === se) && (sa === "all" || s.state === sa));
}
function renderStations() {
  stationLayer.clearLayers();
  $("list").innerHTML = "";
  const list = filteredStations();
  list.forEach((s) => {
    const m = L.circleMarker([s.lat, s.lng], { radius: 9, color: "#fff", weight: 2, fillOpacity: 1, fillColor: s.status === "operational" ? COLORS.operational : COLORS.planned })
      .bindPopup(`<b>${esc(s.name)}</b><br>${esc(s.operator)}<br>${esc(s.city)}, ${esc(s.state)} · ${esc(settingLabel[s.setting])}<br><i>${statusLabel(s.status)}</i><br>${esc(s.notes)}`)
      .addTo(stationLayer);
    const li = document.createElement("li");
    li.innerHTML = `<button type="button"><strong>${esc(s.name)}</strong><small>${esc(s.city)}, ${esc(s.state)} · ${statusLabel(s.status)}</small></button>`;
    li.firstChild.addEventListener("click", () => { map.setView([s.lat, s.lng], 8); m.openPopup(); });
    $("list").appendChild(li);
  });
  $("count").textContent = list.length ? `${list.length} station${list.length === 1 ? "" : "s"} shown` : "No stations match these filters.";
}

/* ---- vehicles ---- */
let vcat = "all";
function renderVehicles() {
  const items = D.vehicles.filter((v) => vcat === "all" || v.category === vcat);
  $("vgrid").innerHTML = items.map((v) =>
    card(v.name, badge(v.maker) + badge(v.tech) + badge(v.market, v.market === "Global reference" ? "ref" : v.market === "India pilot" ? "warn" : ""), `${v.status ? v.status + ". " : ""}${v.notes || ""}`)).join("");
  const onSaleInIndia = D.vehicles.some((v) => (vcat === "all" || v.category === vcat) && v.market === "India on sale");
  const note = $("vnote");
  if (vcat !== "all" && !onSaleInIndia) {
    note.hidden = false;
    note.textContent = `No hydrogen ${vcat} is on sale in India yet. Entries here are pilots or global references.`;
  } else note.hidden = true;
}

/* ---- awareness ---- */
let atopic = "all";
function renderAwareness() {
  $("agrid").innerHTML = D.awareness.filter((a) => atopic === "all" || a.topic === atopic)
    .map((a) => card(a.title, badge(a.topic), a.text)).join("");
}

function tabs(id, attr, set) {
  $(id).addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $(id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    set(b.dataset[attr]);
  });
}

async function init() {
  const res = await Promise.all(KINDS.map((k) => fetch(`/api/${k}`).then((r) => r.json())));
  KINDS.forEach((k, i) => (D[k] = res[i]));

  [...new Set(D.stations.map((s) => s.state))].sort().forEach((s) => $("f-state").insertAdjacentHTML("beforeend", `<option>${esc(s)}</option>`));

  D.plants.forEach((p) => L.circleMarker([p.lat, p.lng], { radius: 8, color: "#fff", weight: 2, fillOpacity: 1, fillColor: COLORS.plant })
    .bindPopup(`<b>${esc(p.name)}</b><br>${esc(p.operator)}<br>${esc(p.state)} · <i>${esc(p.status)}</i><br>${esc(p.notes)}`).addTo(plantLayer));
  D.mobility.filter((m) => m.lat1 != null && m.lat2 != null).forEach((m) =>
    L.polyline([[m.lat1, m.lng1], [m.lat2, m.lng2]], { color: "#0a7e8c", weight: 3, dashArray: "6 8", opacity: 0.7 })
      .bindTooltip(`${esc(m.title)} (${esc(m.status)}; straight line, not the road route)`).addTo(corrLayer));

  ["f-status", "f-setting", "f-state"].forEach((id) => $(id).addEventListener("change", renderStations));
  $("f-plants").addEventListener("change", (e) => (e.target.checked ? plantLayer.addTo(map) : map.removeLayer(plantLayer)));
  $("f-corr").addEventListener("change", (e) => (e.target.checked ? corrLayer.addTo(map) : map.removeLayer(corrLayer)));
  renderStations();

  const op = D.stations.filter((s) => s.status === "operational").length;
  $("stats").innerHTML = [
    [op, "stations reported operational"], [D.stations.length - op, "stations planned or funded"],
    [D.vehicles.length, "vehicle models listed"], [D.schemes.length, "schemes and notes"],
  ].map(([v, l]) => `<div class="stat"><b>${v}</b>${l}</div>`).join("");

  tabs("vtabs", "cat", (c) => { vcat = c; renderVehicles(); });
  tabs("atabs", "topic", (t) => { atopic = t; renderAwareness(); });
  renderVehicles(); renderAwareness();

  $("pgrid").innerHTML = D.plants.map((p) => card(p.name, badge(p.status, "warn") + badge(p.operator) + badge(p.state), p.notes)).join("");
  $("mgrid").innerHTML = D.mobility.map((m) => card(m.title, badge(m.status, m.status === "operating" ? "" : "warn") + badge(m.operators), `${m.route ? m.route + ". " : ""}${m.vehicles ? m.vehicles + ". " : ""}${m.notes || ""}`)).join("");
  $("igrid").innerHTML = D.industrial.map((i) => card(i.title, badge(i.examples), i.text)).join("");
  $("sgrid").innerHTML = D.schemes.map((s) => card(s.title, badge(s.type, s.type === "note" ? "warn" : "") + badge(s.amount), s.text)).join("");
}

init().catch(() => { $("count").textContent = "Could not load data. Reload the page."; });
