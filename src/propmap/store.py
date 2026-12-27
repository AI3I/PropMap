"""Saved sites, settings and saved studies in SQLite (one JSON document per row). Rows can belong to a
user (owner); shared rows (radio templates) have no owner."""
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
    cols = [r[1] for r in c.execute("PRAGMA table_info(items)")]
    if "owner" not in cols:
        c.execute("ALTER TABLE items ADD COLUMN owner TEXT")
    if "shared" not in cols:   # 1 = every user can see and edit it (locations)
        c.execute("ALTER TABLE items ADD COLUMN shared INTEGER DEFAULT 0")
    return c


def list_items(kind, owner=None):
    """owner=None: every row of that kind (shared kinds); otherwise only that user's rows."""
    q, a = ("SELECT doc FROM items WHERE kind=? ORDER BY updated", (kind,)) if owner is None else \
        ("SELECT doc FROM items WHERE kind=? AND owner=? ORDER BY updated", (kind, owner))
    with _lock, _conn() as c:
        rows = c.execute(q, a).fetchall()
    return [json.loads(r[0]) for r in rows]


def get_item(kind, item_id, owner=None):
    q, a = ("SELECT doc FROM items WHERE kind=? AND id=?", (kind, item_id)) if owner is None else \
        ("SELECT doc FROM items WHERE kind=? AND id=? AND owner=?", (kind, item_id, owner))
    with _lock, _conn() as c:
        r = c.execute(q, a).fetchone()
    return json.loads(r[0]) if r else None


def put_item(kind, doc, owner=None):
    doc = dict(doc)
    doc.setdefault("id", uuid.uuid4().hex[:10])
    with _lock, _conn() as c:
        r = c.execute("SELECT owner, shared FROM items WHERE kind=? AND id=?", (kind, doc["id"])).fetchone()
        if r and owner is not None and r[0] not in (None, owner):   # someone else's id: never overwrite it
            doc["id"] = uuid.uuid4().hex[:10]
        elif r and owner is None:
            owner = r[0]                                              # internal updates keep the owner
        shared = r[1] if r and r[0] == owner else 0                 # keep a row's sharing
        c.execute("INSERT OR REPLACE INTO items (kind, id, doc, updated, owner, shared) VALUES (?,?,?,?,?,?)",
                  (kind, doc["id"], json.dumps(doc), time.time(), owner, shared or 0))
    return doc


def delete_item(kind, item_id, owner=None):
    q, a = ("DELETE FROM items WHERE kind=? AND id=?", (kind, item_id)) if owner is None else \
        ("DELETE FROM items WHERE kind=? AND id=? AND owner=?", (kind, item_id, owner))
    with _lock, _conn() as c:
        c.execute(q, a)


def adopt_unowned(kinds, owner):
    """Give rows from before accounts existed to the first admin."""
    with _lock, _conn() as c:
        c.execute(f"UPDATE items SET owner=? WHERE owner IS NULL AND kind IN ({','.join('?' * len(kinds))})",
                  (owner, *kinds))


def delete_owned(owner):
    with _lock, _conn() as c:
        c.execute("DELETE FROM items WHERE owner=?", (owner,))


# ---------------------------------------------------------------- shared rows (locations)

def list_visible(kind, owner):
    """A user's own rows plus everyone's shared ones: [(doc, owner, shared)]."""
    with _lock, _conn() as c:
        rows = c.execute("SELECT doc, owner, shared FROM items WHERE kind=? AND (owner=? OR shared=1) ORDER BY updated",
                         (kind, owner)).fetchall()
    return [(json.loads(d), o, bool(sh)) for d, o, sh in rows]


def get_row(kind, item_id):
    """(doc, owner, shared) or None."""
    with _lock, _conn() as c:
        r = c.execute("SELECT doc, owner, shared FROM items WHERE kind=? AND id=?", (kind, item_id)).fetchone()
    return (json.loads(r[0]), r[1], bool(r[2])) if r else None


def put_row(kind, doc, owner, shared):
    """Write a row with an explicit owner and shared flag (the caller has checked it may)."""
    doc = dict(doc)
    doc.setdefault("id", uuid.uuid4().hex[:10])
    with _lock, _conn() as c:
        c.execute("INSERT OR REPLACE INTO items (kind, id, doc, updated, owner, shared) VALUES (?,?,?,?,?,?)",
                  (kind, doc["id"], json.dumps(doc), time.time(), owner, int(bool(shared))))
    return doc


def give_shared(from_owner, to_owner):
    with _lock, _conn() as c:
        c.execute("UPDATE items SET owner=? WHERE owner=? AND shared=1", (to_owner, from_owner))
