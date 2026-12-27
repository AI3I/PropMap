"""Manage PropMap accounts from the server's shell (for the first admin, or when locked out).

    propmap-user list
    propmap-user add NAME [--admin]      (asks for the password)
    propmap-user password NAME           (asks for the new password)
    propmap-user email NAME ADDRESS      (for password reset; "" removes it)
    propmap-user name NAME "Full Name"   ("" removes it)
    propmap-user callsign NAME CALL      ("" removes it)
    propmap-user admin NAME on|off
    propmap-user disable NAME | enable NAME
"""
import getpass
import sys

from . import auth


def _find(name):
    u = next((u for u in auth.list_users() if u["username"].lower() == name.lower()), None)
    if u is None:
        sys.exit(f"no user called {name}")
    return u


def _ask():
    p1 = getpass.getpass("Password: ")
    if p1 != getpass.getpass("Again: "):
        sys.exit("the passwords didn't match")
    return p1


def main(argv=None):
    a = list(sys.argv[1:] if argv is None else argv)
    if not a or a[0] in ("-h", "--help"):
        print(__doc__.strip()); return
    cmd, rest = a[0], a[1:]
    try:
        if cmd == "list":
            for u in auth.list_users():
                print(f"{u['username']:<20} {'admin' if u['admin'] else 'user ':<6} {u['callsign'] or '-':<10} {u['name'] or '-':<24} {u['email'] or '-':<32} {'disabled' if u['disabled'] else ''}")
        elif cmd == "add" and rest:
            auth.add_user(rest[0], _ask(), admin="--admin" in rest); print(f"added {rest[0]}")
        elif cmd == "password" and rest:
            auth.update_user(_find(rest[0])["id"], password=_ask()); print("password changed")
        elif cmd in ("name", "callsign") and len(rest) == 2:
            auth.update_user(_find(rest[0])["id"], **{cmd: rest[1]}); print("done")
        elif cmd == "email" and len(rest) == 2:
            auth.update_user(_find(rest[0])["id"], email=rest[1]); print("done")
        elif cmd == "admin" and len(rest) == 2:
            auth.update_user(_find(rest[0])["id"], admin=rest[1] == "on"); print("done")
        elif cmd in ("disable", "enable") and rest:
            auth.update_user(_find(rest[0])["id"], disabled=cmd == "disable"); print("done")
        else:
            print(__doc__.strip()); sys.exit(2)
    except ValueError as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
