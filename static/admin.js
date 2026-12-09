const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let schema = {}, kind = null, items = [], editingId = null;

async function api(path, method = "GET", body) {
  const r = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/api/login") { showLogin(); throw new Error("Please log in again"); }
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

function showLogin(enabled = true) {
  $("dash").hidden = true; $("logout").hidden = true; $("login").hidden = false;
  $("disabled").hidden = enabled; $("loginform").hidden = !enabled;
}

async function showDash() {
  $("login").hidden = true; $("dash").hidden = false; $("logout").hidden = false;
  schema = await api("/api/schema");
  const keys = Object.keys(schema);
  const lists = await Promise.all(keys.map((k) => api(`/api/${k}`)));
  $("counts").innerHTML = keys.map((k, i) => `<div class="stat"><b>${lists[i].length}</b>${esc(schema[k].label)}</div>`).join("");
  $("kinds").innerHTML = keys.map((k) => `<button data-k="${k}">${esc(schema[k].label)}</button>`).join("");
  selectKind(kind && schema[kind] ? kind : keys[0]);
}

async function selectKind(k) {
  kind = k;
  $("kinds").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
  $("kindtitle").textContent = schema[k].label;
  $("editform").hidden = true;
  items = await api(`/api/${k}`);
  renderTable();
}

function renderTable() {
  const cols = schema[kind].fields.filter((f) => f.type !== "textarea").slice(0, 4);
  $("table").innerHTML =
    `<thead><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}<th></th></tr></thead><tbody>` +
    (items.length ? items.map((it) =>
      `<tr>${cols.map((c) => `<td>${esc(it[c.name])}</td>`).join("")}<td>
        <button class="btn" data-edit="${it.id}">Edit</button>
        <button class="btn danger" data-del="${it.id}">Delete</button></td></tr>`).join("")
      : `<tr><td colspan="${cols.length + 1}">Nothing here yet. Use Add new.</td></tr>`) + "</tbody>";
}

function openForm(item) {
  editingId = item ? item.id : null;
  $("formtitle").textContent = item ? "Edit entry" : "Add new entry";
  $("fields").innerHTML = schema[kind].fields.map((f) => {
    const v = item ? item[f.name] ?? "" : "";
    const req = f.required ? " required" : "";
    let input;
    if (f.type === "textarea") input = `<textarea name="${f.name}" rows="3"${req}>${esc(v)}</textarea>`;
    else if (f.type === "select") input = `<select name="${f.name}"${req}>${f.options.map((o) => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    else if (f.type === "number") input = `<input name="${f.name}" type="number" step="any" value="${esc(v)}"${req}>`;
    else input = `<input name="${f.name}" value="${esc(v)}"${req}>`;
    return `<label>${esc(f.label)}${f.required ? " *" : ""}${input}</label>`;
  }).join("");
  $("formerr").textContent = "";
  $("editform").hidden = false;
  $("editform").scrollIntoView({ block: "nearest" });
}

$("kinds").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) selectKind(b.dataset.k); });
$("addnew").addEventListener("click", () => openForm(null));
$("cancel").addEventListener("click", () => ($("editform").hidden = true));
$("table").addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
  if (ed) openForm(items.find((i) => i.id == ed.dataset.edit));
  if (del && confirm("Delete this entry? This cannot be undone.")) {
    try { await api(`/api/${kind}/${del.dataset.del}`, "DELETE"); await showDash(); } catch (err) { alert(err.message); }
  }
});
$("editform").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target).entries());
  try {
    if (editingId) await api(`/api/${kind}/${editingId}`, "PUT", body);
    else await api(`/api/${kind}`, "POST", body);
    await showDash();
  } catch (err) { $("formerr").textContent = err.message; }
});
$("loginform").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("loginerr").textContent = "";
  try { await api("/api/login", "POST", Object.fromEntries(new FormData(e.target).entries())); e.target.reset(); await showDash(); }
  catch (err) { $("loginerr").textContent = err.message; }
});
$("logout").addEventListener("click", async () => { await api("/api/logout", "POST"); showLogin(); });

(async () => {
  const me = await api("/api/me");
  if (!me.enabled) return showLogin(false);
  me.admin ? showDash() : showLogin(true);
})();
