"""Saved sites and settings in SQLite (one JSON document per row)."""
import json
import os
import sqlite3
import threading
import time
import uuid

DB_PATH = os.environ.get("PROPMAP_DB",
                         os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                                      "data", "propmap.db"))
_lock = threading.Lock()


def _conn():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    c = sqlite3.connect(DB_PATH)
    c.execute("CREATE TABLE IF NOT EXISTS items (kind TEXT, id TEXT, doc TEXT, updated REAL, PRIMARY KEY (kind, id))")
    return c


def list_items(kind):
    with _lock, _conn() as c:
        rows = c.execute("SELECT doc FROM items WHERE kind=? ORDER BY updated", (kind,)).fetchall()
    return [json.loads(r[0]) for r in rows]


def get_item(kind, item_id):
    with _lock, _conn() as c:
        r = c.execute("SELECT doc FROM items WHERE kind=? AND id=?", (kind, item_id)).fetchone()
    return json.loads(r[0]) if r else None


def put_item(kind, doc):
    doc = dict(doc)
    doc.setdefault("id", uuid.uuid4().hex[:10])
    with _lock, _conn() as c:
        c.execute("INSERT OR REPLACE INTO items VALUES (?,?,?,?)", (kind, doc["id"], json.dumps(doc), time.time()))
    return doc


def delete_item(kind, item_id):
    with _lock, _conn() as c:
        c.execute("DELETE FROM items WHERE kind=? AND id=?", (kind, item_id))
