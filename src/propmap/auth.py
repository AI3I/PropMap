"""Accounts and sign-in: users, password hashes and session cookies, in the same SQLite file.

Passwords are stored as scrypt hashes. An existing nginx htpasswd file (apr1 or SHA-512 crypt hashes) can be imported
once, so people keep the password they already use; it is re-hashed with scrypt at their first sign-in.
"""
import base64
import hashlib
import hmac
import os
import secrets
import sqlite3
import time

from . import store

SESSION_COOKIE = "propmap_session"
SESSION_DAYS = 30
NAME_OK = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")


def _conn():
    c = store._conn()
    c.execute("""CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, pw TEXT, admin INTEGER DEFAULT 0,
        disabled INTEGER DEFAULT 0, created REAL, last_login REAL)""")
    c.execute("CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT, expires REAL)")
    if "as_user" not in [r[1] for r in c.execute("PRAGMA table_info(sessions)")]:
        c.execute("ALTER TABLE sessions ADD COLUMN as_user TEXT")   # an administrator acting as another user
    cols = [r[1] for r in c.execute("PRAGMA table_info(users)")]
    for col in ("email", "name", "callsign"):
        if col not in cols:
            c.execute(f"ALTER TABLE users ADD COLUMN {col} TEXT")
    if "power" not in cols:   # 1 Power User (sees shared locations), 2 Site Manager (also changes them)
        c.execute("ALTER TABLE users ADD COLUMN power INTEGER DEFAULT 0")
    # password-reset links: only a hash of the token is kept; one hour, single use
    c.execute("CREATE TABLE IF NOT EXISTS resets (token_hash TEXT PRIMARY KEY, user_id TEXT, expires REAL)")
    return c


# ---------------------------------------------------------------- password hashes

def hash_password(pw):
    salt = os.urandom(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return "scrypt$16384$8$1$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(h).decode()


_APR_CHARS = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _apr1(pw, salt):
    """Apache's apr1 MD5-crypt (what `openssl passwd -apr1` and htpasswd -m write)."""
    pw, salt = pw.encode(), salt.encode()
    alt = hashlib.md5(pw + salt + pw).digest()
    ctx = pw + b"$apr1$" + salt
    ctx += (alt * (len(pw) // 16 + 1))[:len(pw)]
    i = len(pw)
    while i:
        ctx += b"\0" if i & 1 else pw[:1]
        i >>= 1
    final = hashlib.md5(ctx).digest()
    for i in range(1000):
        c = (pw if i & 1 else final) + (salt if i % 3 else b"") + (pw if i % 7 else b"") + (final if i & 1 else pw)
        final = hashlib.md5(c).digest()
    out = ""
    for a, b, c in ((0, 6, 12), (1, 7, 13), (2, 8, 14), (3, 9, 15), (4, 10, 5)):
        v = (final[a] << 16) | (final[b] << 8) | final[c]
        for _ in range(4):
            out += _APR_CHARS[v & 0x3f]
            v >>= 6
    v = final[11]
    for _ in range(2):
        out += _APR_CHARS[v & 0x3f]
        v >>= 6
    return "$apr1$" + salt.decode() + "$" + out


def _sha512_crypt(pw, setting):
    """glibc SHA-512 crypt ($6$), what `openssl passwd -6` and modern htpasswd write."""
    parts = setting.split("$")
    rounds, salt = 5000, parts[2]
    custom = salt.startswith("rounds=")
    if custom:
        rounds = max(1000, min(999999999, int(salt[7:]))); salt = parts[3]
    salt = salt[:16]
    p, sb = pw.encode(), salt.encode()
    b = hashlib.sha512(p + sb + p).digest()
    a = p + sb + (b * (len(p) // 64 + 1))[:len(p)]
    i = len(p)
    while i:
        a += b if i & 1 else p
        i >>= 1
    a = hashlib.sha512(a).digest()
    dp = hashlib.sha512(p * len(p)).digest()
    P = (dp * (len(p) // 64 + 1))[:len(p)]
    ds = hashlib.sha512(sb * (16 + a[0])).digest()
    S = (ds * (len(sb) // 64 + 1))[:len(sb)]
    c = a
    for r in range(rounds):
        x = (P if r & 1 else c) + (S if r % 3 else b"") + (P if r % 7 else b"") + (c if r & 1 else P)
        c = hashlib.sha512(x).digest()
    order = [(0, 21, 42), (22, 43, 1), (44, 2, 23), (3, 24, 45), (25, 46, 4), (47, 5, 26), (6, 27, 48),
             (28, 49, 7), (50, 8, 29), (9, 30, 51), (31, 52, 10), (53, 11, 32), (12, 33, 54), (34, 55, 13),
             (56, 14, 35), (15, 36, 57), (37, 58, 16), (59, 17, 38), (18, 39, 60), (40, 61, 19), (62, 20, 41)]
    out = ""
    for x, y, z in order:
        v = (c[x] << 16) | (c[y] << 8) | c[z]
        for _ in range(4):
            out += _APR_CHARS[v & 0x3f]; v >>= 6
    v = c[63]
    for _ in range(2):
        out += _APR_CHARS[v & 0x3f]; v >>= 6
    return "$6$" + (f"rounds={rounds}$" if custom else "") + salt + "$" + out


def check_password(pw, stored):
    if not stored:
        return False
    if stored.startswith("scrypt$"):
        _, n, r, p, salt, h = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p), dklen=32)
        return hmac.compare_digest(got, base64.b64decode(h))
    if stored.startswith("$apr1$"):
        salt = stored.split("$")[2]
        return hmac.compare_digest(_apr1(pw, salt), stored)
    if stored.startswith("$6$"):
        return hmac.compare_digest(_sha512_crypt(pw, stored), stored)
    return False


# ---------------------------------------------------------------- users

def _row(r):
    return None if r is None else {"id": r[0], "username": r[1], "admin": bool(r[3]), "disabled": bool(r[4]),
                                   "created": r[5], "last_login": r[6], "email": r[7] or "", "name": r[8] or "",
                                   "callsign": r[9] or "", "power": bool(r[3] or r[10]),
                                   "sites": bool(r[3] or (r[10] or 0) >= 2),   # may change shared locations
                                   "role": "admin" if r[3] else {1: "power", 2: "manager"}.get(r[10] or 0, "user")}


_COLS = "id, username, pw, admin, disabled, created, last_login, email, name, callsign, power"
ROLES = ("user", "power", "manager", "admin")


def role_flags(role):
    """(admin, power level) for a role name: power 1 = Power User, 2 = Site Manager."""
    if role not in ROLES:
        raise ValueError("the role must be user, power, manager or admin")
    return role == "admin", {"power": 1, "manager": 2}.get(role, 0)


def display_name(u):
    """How a user is shown to others: their callsign, else their user name."""
    return (u or {}).get("callsign") or (u or {}).get("username", "?")


def list_users():
    with store._lock, _conn() as c:
        return [_row(r) for r in c.execute(f"SELECT {_COLS} FROM users ORDER BY username COLLATE NOCASE")]


def get_user(uid):
    with store._lock, _conn() as c:
        return _row(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (uid,)).fetchone())


def user_count():
    with store._lock, _conn() as c:
        return c.execute("SELECT COUNT(*) FROM users").fetchone()[0]


def _check_name(name):
    name = (name or "").strip()
    if not 2 <= len(name) <= 32 or not set(name) <= NAME_OK:
        raise ValueError("user names are 2–32 letters, digits, dots, dashes or underscores")
    return name


def _check_email(email):
    email = (email or "").strip()
    if email and (len(email) > 254 or email.count("@") != 1 or "." not in email.split("@")[1] or any(ch.isspace() for ch in email)):
        raise ValueError("that doesn't look like an email address")
    return email or None


def _check_person(name):
    name = " ".join((name or "").split())
    if len(name) > 80:
        raise ValueError("names are at most 80 characters")
    return name or None


def _check_call(call):
    call = (call or "").strip().upper()
    if call and not (3 <= len(call) <= 12 and set(call) <= set("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/-")):
        raise ValueError("callsigns are 3–12 letters, digits or /")
    return call or None


def _check_pw(pw):
    if len(pw or "") < 8:
        raise ValueError("passwords need at least 8 characters")
    return pw


def add_user(username, password=None, admin=False, pw_hash=None, email=None, name=None, callsign=None, power=False):
    username = _check_name(username)
    email, name, callsign = _check_email(email), _check_person(name), _check_call(callsign)
    pw = pw_hash or hash_password(_check_pw(password))
    uid = secrets.token_hex(5)
    try:
        with store._lock, _conn() as c:
            c.execute("INSERT INTO users (id, username, pw, admin, disabled, created, email, name, callsign, power) VALUES (?,?,?,?,0,?,?,?,?,?)",
                      (uid, username, pw, int(bool(admin)), time.time(), email, name, callsign, int(power or 0)))
    except sqlite3.IntegrityError:
        raise ValueError(f"there is already a user called {username}")
    return get_user(uid)


def update_user(uid, username=None, password=None, admin=None, disabled=None, email=None, name=None, callsign=None, power=None):
    sets, args = [], []
    if name is not None:
        sets.append("name=?"); args.append(_check_person(name))
    if callsign is not None:
        sets.append("callsign=?"); args.append(_check_call(callsign))
    if email is not None:
        sets.append("email=?"); args.append(_check_email(email))
    if username is not None:
        sets.append("username=?"); args.append(_check_name(username))
    if password:
        sets.append("pw=?"); args.append(hash_password(_check_pw(password)))
    if admin is not None:
        sets.append("admin=?"); args.append(int(bool(admin)))
    if power is not None:
        sets.append("power=?"); args.append(int(power))
    if disabled is not None:
        sets.append("disabled=?"); args.append(int(bool(disabled)))
    if sets:
        try:
            with store._lock, _conn() as c:
                c.execute(f"UPDATE users SET {', '.join(sets)} WHERE id=?", (*args, uid))
                if password or disabled:   # a new password or a disabled account signs out everywhere
                    c.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
                    c.execute("DELETE FROM resets WHERE user_id=?", (uid,))
        except sqlite3.IntegrityError:
            raise ValueError(f"there is already a user called {username}")
    return get_user(uid)


def delete_user(uid):
    with store._lock, _conn() as c:
        c.execute("DELETE FROM resets WHERE user_id=?", (uid,))
        c.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
        c.execute("DELETE FROM users WHERE id=?", (uid,))


def active_admins():
    return [u for u in list_users() if u["admin"] and not u["disabled"]]


# ---------------------------------------------------------------- sign-in

def sign_in(username, password):
    with store._lock, _conn() as c:
        r = c.execute(f"SELECT {_COLS} FROM users WHERE username=?", ((username or "").strip(),)).fetchone()
    if r is None or r[4] or not check_password(password or "", r[2]):
        hash_password("x")   # same work either way, so timing doesn't tell which names exist
        return None
    token = secrets.token_urlsafe(32)
    with store._lock, _conn() as c:
        if not r[2].startswith("scrypt$"):   # imported htpasswd hash: upgrade it now that we have the password
            c.execute("UPDATE users SET pw=? WHERE id=?", (hash_password(password), r[0]))
        c.execute("UPDATE users SET last_login=? WHERE id=?", (time.time(), r[0]))
        c.execute("DELETE FROM sessions WHERE expires<?", (time.time(),))
        c.execute("INSERT INTO sessions (token, user_id, expires) VALUES (?,?,?)", (token, r[0], time.time() + SESSION_DAYS * 86400))
    return token


def session_user(token):
    """The user a session acts for. An administrator acting as someone else gets that user, with
    acting_by naming the administrator; it lapses if they stop being an administrator or the
    other user is disabled or deleted."""
    if not token:
        return None
    cols = ', '.join('u.' + k.strip() for k in _COLS.split(','))
    with store._lock, _conn() as c:
        r = c.execute(f"""SELECT {cols}, s.as_user FROM sessions s JOIN users u ON u.id=s.user_id
                         WHERE s.token=? AND s.expires>? AND u.disabled=0""", (token, time.time())).fetchone()
        if r is None:
            return None
        real = _row(r[:-1])
        if r[-1] and real["admin"]:
            t = c.execute(f"SELECT {_COLS} FROM users WHERE id=? AND disabled=0", (r[-1],)).fetchone()
            if t:
                return {**_row(t), "acting_by": {"id": real["id"], "username": real["username"]}}
    return real


def act_as(token, user_id):
    """Start (user_id) or stop (None) acting as another user in this session."""
    with store._lock, _conn() as c:
        c.execute("UPDATE sessions SET as_user=? WHERE token=?", (user_id, token))


def sign_out(token):
    with store._lock, _conn() as c:
        c.execute("DELETE FROM sessions WHERE token=?", (token,))


def import_htpasswd(path):
    """First start only (no users yet): bring in an nginx htpasswd file's users as admins, keeping their
    passwords. Returns the names imported."""
    if user_count() or not path or not os.path.isfile(path):
        return []
    names = []
    with open(path) as f:
        for line in f:
            name, _, h = line.strip().partition(":")
            if name and h.startswith(("$apr1$", "$6$")):
                add_user(name, pw_hash=h, admin=True)
                names.append(name)
    return names


# ---------------------------------------------------------------- password reset by email

RESET_MINUTES = 60
_last_reset = {}   # user id -> time of the last link sent (one per few minutes)


def reset_request(login):
    """For a user name or email address: (user, token) for a new one-hour reset link, or None (unknown,
    disabled, no email, or a link was sent in the last 3 minutes). The caller says the same either way."""
    login = (login or "").strip()
    if not login:
        return None
    with store._lock, _conn() as c:
        rows = c.execute(f"SELECT {_COLS} FROM users WHERE username=? OR email=? COLLATE NOCASE", (login, login)).fetchall()
    if len(rows) != 1:
        return None
    u = _row(rows[0])
    if u["disabled"] or not u["email"] or time.time() - _last_reset.get(u["id"], 0) < 180:
        return None
    _last_reset[u["id"]] = time.time()
    token = secrets.token_urlsafe(32)
    with store._lock, _conn() as c:
        c.execute("DELETE FROM resets WHERE expires<? OR user_id=?", (time.time(), u["id"]))
        c.execute("INSERT INTO resets VALUES (?,?,?)",
                  (hashlib.sha256(token.encode()).hexdigest(), u["id"], time.time() + RESET_MINUTES * 60))
    return u, token


def reset_user(token):
    """The user a reset link belongs to, if it's still good."""
    with store._lock, _conn() as c:
        r = c.execute("SELECT user_id FROM resets WHERE token_hash=? AND expires>?",
                      (hashlib.sha256((token or "").encode()).hexdigest(), time.time())).fetchone()
    u = r and get_user(r[0])
    return u if u and not u["disabled"] else None


def reset_password(token, password):
    """Set a new password from a reset link (used up), signing the user out everywhere."""
    u = reset_user(token)
    if not u:
        raise ValueError("this reset link has expired or was already used: ask for a new one")
    update_user(u["id"], password=password)   # also removes sessions and reset links
    return u
