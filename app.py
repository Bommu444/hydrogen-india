import json
import os
import secrets
import sqlite3
import time
from functools import wraps
from hmac import compare_digest
from pathlib import Path

from flask import Flask, abort, g, jsonify, render_template, request, session

BASE = Path(__file__).parent
DB_PATH = os.environ.get("DB_PATH", str(BASE / "data" / "h2.db"))
ADMIN_USER = os.environ.get("ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")  # admin login is disabled until this is set

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY") or secrets.token_hex(32)
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax")


def F(name, label, type="text", required=False, options=None):
    return {"name": name, "label": label, "type": type, "required": required, "options": options or []}


SCHEMA = {
    "stations": {"label": "Refuelling stations", "fields": [
        F("name", "Name", required=True), F("operator", "Operator"), F("state", "State", required=True),
        F("city", "City"), F("lat", "Latitude", "number", True), F("lng", "Longitude", "number", True),
        F("status", "Status", "select", True, ["operational", "planned"]),
        F("setting", "Location type", "select", True, ["highway", "city", "industrial"]),
        F("notes", "Notes", "textarea")]},
    "vehicles": {"label": "Vehicles", "fields": [
        F("name", "Model", required=True), F("maker", "Maker", required=True),
        F("category", "Category", "select", True, ["four-wheeler", "two-wheeler", "bus", "truck"]),
        F("tech", "Technology", "select", True, ["Fuel cell", "Hydrogen ICE"]),
        F("market", "Market", "select", True, ["India on sale", "India pilot", "Global reference"]),
        F("status", "Status"), F("notes", "Notes", "textarea")]},
    "plants": {"label": "Production plants", "fields": [
        F("name", "Name", required=True), F("operator", "Operator"), F("state", "State"),
        F("lat", "Latitude", "number", True), F("lng", "Longitude", "number", True),
        F("status", "Status", "select", True, ["operating", "pilot", "under construction", "under development"]),
        F("notes", "Notes", "textarea")]},
    "mobility": {"label": "Mobility pilots and corridors", "fields": [
        F("title", "Title", required=True), F("route", "Route"), F("operators", "Operators"),
        F("vehicles", "Vehicles"), F("status", "Status", "select", True, ["operating", "pilot", "planned"]),
        F("notes", "Notes", "textarea"),
        F("lat1", "Start latitude", "number"), F("lng1", "Start longitude", "number"),
        F("lat2", "End latitude", "number"), F("lng2", "End longitude", "number")]},
    "industrial": {"label": "Industrial applications", "fields": [
        F("title", "Title", required=True), F("text", "Description", "textarea", True), F("examples", "Examples")]},
    "schemes": {"label": "Government schemes and subsidies", "fields": [
        F("title", "Title", required=True), F("type", "Type", "select", True, ["scheme", "subsidy", "target", "note"]),
        F("text", "Description", "textarea", True), F("amount", "Amount or size")]},
    "awareness": {"label": "Awareness and sustainability", "fields": [
        F("title", "Title", required=True),
        F("topic", "Topic", "select", True, ["basics", "safety", "sustainability", "myths"]),
        F("text", "Content", "textarea", True)]},
}


# ---------- database ----------
def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_):
    db = g.pop("db", None)
    if db:
        db.close()


def init_db():
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, data TEXT NOT NULL)")
    con.execute("CREATE INDEX IF NOT EXISTS idx_kind ON items(kind)")
    if con.execute("SELECT COUNT(*) FROM items").fetchone()[0] == 0:
        seed = json.loads((BASE / "data" / "seed.json").read_text(encoding="utf-8"))
        for kind, rows in seed.items():
            for row in rows:
                con.execute("INSERT INTO items(kind, data) VALUES (?, ?)", (kind, json.dumps(row, ensure_ascii=False)))
    con.commit()
    con.close()


def clean(kind, payload):
    out = {}
    for f in SCHEMA[kind]["fields"]:
        v = payload.get(f["name"])
        if v is None or (isinstance(v, str) and not v.strip()):
            if f["required"]:
                raise ValueError(f"{f['label']} is required")
            continue
        if f["type"] == "number":
            try:
                v = float(v)
            except (TypeError, ValueError):
                raise ValueError(f"{f['label']} must be a number")
            if f["name"].startswith("lat") and not -90 <= v <= 90:
                raise ValueError(f"{f['label']} must be between -90 and 90")
            if f["name"].startswith("lng") and not -180 <= v <= 180:
                raise ValueError(f"{f['label']} must be between -180 and 180")
        else:
            v = str(v).strip()[:2000]
            if f["type"] == "select" and v not in f["options"]:
                raise ValueError(f"{f['label']} must be one of: {', '.join(f['options'])}")
        out[f["name"]] = v
    return out


def row_out(r):
    return {"id": r["id"], **json.loads(r["data"])}


def admin_required(fn):
    @wraps(fn)
    def wrapper(*a, **kw):
        if not session.get("admin"):
            return jsonify(error="Admin login required"), 401
        return fn(*a, **kw)
    return wrapper


# ---------- pages ----------
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/admin")
def admin():
    return render_template("admin.html")


@app.route("/health")
def health():
    return {"status": "ok"}


# ---------- public API ----------
@app.route("/api/schema")
def schema():
    return jsonify(SCHEMA)


@app.route("/api/<kind>")
def list_items(kind):
    if kind not in SCHEMA:
        abort(404)
    rows = get_db().execute("SELECT * FROM items WHERE kind=? ORDER BY id", (kind,)).fetchall()
    return jsonify([row_out(r) for r in rows])


# ---------- admin API ----------
@app.route("/api/me")
def me():
    return jsonify(admin=bool(session.get("admin")), enabled=bool(ADMIN_PASSWORD))


@app.route("/api/login", methods=["POST"])
def login():
    if not ADMIN_PASSWORD:
        return jsonify(error="Admin is disabled. Start the container with ADMIN_PASSWORD set."), 503
    body = request.get_json(silent=True) or {}
    ok_user = compare_digest(str(body.get("username", "")), ADMIN_USER)
    ok_pass = compare_digest(str(body.get("password", "")), ADMIN_PASSWORD)
    if not (ok_user and ok_pass):
        time.sleep(0.8)  # slows down password guessing
        return jsonify(error="Wrong username or password"), 401
    session.clear()
    session["admin"] = True
    return jsonify(ok=True)


@app.route("/api/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify(ok=True)


@app.route("/api/<kind>", methods=["POST"])
@admin_required
def create_item(kind):
    if kind not in SCHEMA:
        abort(404)
    try:
        data = clean(kind, request.get_json(silent=True) or {})
    except ValueError as e:
        return jsonify(error=str(e)), 400
    db = get_db()
    cur = db.execute("INSERT INTO items(kind, data) VALUES (?, ?)", (kind, json.dumps(data, ensure_ascii=False)))
    db.commit()
    return jsonify(id=cur.lastrowid, **data), 201


@app.route("/api/<kind>/<int:item_id>", methods=["PUT"])
@admin_required
def update_item(kind, item_id):
    if kind not in SCHEMA:
        abort(404)
    try:
        data = clean(kind, request.get_json(silent=True) or {})
    except ValueError as e:
        return jsonify(error=str(e)), 400
    db = get_db()
    cur = db.execute("UPDATE items SET data=? WHERE id=? AND kind=?", (json.dumps(data, ensure_ascii=False), item_id, kind))
    db.commit()
    if cur.rowcount == 0:
        abort(404)
    return jsonify(id=item_id, **data)


@app.route("/api/<kind>/<int:item_id>", methods=["DELETE"])
@admin_required
def delete_item(kind, item_id):
    if kind not in SCHEMA:
        abort(404)
    db = get_db()
    cur = db.execute("DELETE FROM items WHERE id=? AND kind=?", (item_id, kind))
    db.commit()
    if cur.rowcount == 0:
        abort(404)
    return jsonify(ok=True)


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=True)
