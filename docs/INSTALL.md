# Installing PropMap

PropMap runs on Linux (x86-64 or ARM64) and needs about 300 MB of disk plus room for the
terrain cache (a few hundred MB for a typical region). Any modern CPU works; studies use
every core.

- [Service install (recommended)](#service-install)
- [Publishing with nginx, HTTPS and a login](#publishing-on-a-domain)
- [Docker / Podman](#docker--podman)
- [Development](#development)
- [SELinux](#selinux)
- [Settings](#settings)
- [Upgrading, backing up, uninstalling](#upgrading)
- [Troubleshooting](#troubleshooting)

## Service install

    git clone --recurse-submodules https://github.com/AI3I/PropMap.git
    cd PropMap
    sudo ./deploy/install.sh

The installer:

1. installs the build tools it needs with your package manager (`g++`, `make`, Python 3.10+
   with `venv`, `rsync`, `curl`, `openssl`);
2. fetches NTIA's ITM sources if the clone has no submodule (for example a ZIP download);
3. copies PropMap to `/opt/PropMap`, builds the engine and a Python virtual environment;
4. checks the engine against NTIA's reference results;
5. creates a `propmap` system user, writes `/etc/propmap.env`, and starts the service
   (systemd or OpenRC) on `127.0.0.1:8095`.

Saved locations, radios, settings and the terrain cache live in `/var/lib/propmap`.

### Tested distributions

| Family | Versions | Package manager | Init |
|---|---|---|---|
| Debian | 12, 13 | apt | systemd |
| Ubuntu | 22.04, 24.04 | apt | systemd |
| Fedora | current | dnf | systemd |
| RHEL, Rocky Linux, AlmaLinux | 9 | dnf (certbot from EPEL) | systemd |
| openSUSE | Leap 15.6 (uses Python 3.11), Tumbleweed | zypper | systemd |
| Arch Linux | rolling | pacman | systemd |
| Alpine Linux | 3.20+ | apk | OpenRC |

Other distributions work if you install the tools yourself and pass `--no-deps`.

### Installer options

| Option | What it does |
|---|---|
| `--host ADDR` | listen address (default `127.0.0.1`). Use `0.0.0.0` only if nothing sits in front of PropMap. |
| `--port N` | listen port (default `8095`) |
| `--max-cells N` | cells per study (default 4000000); see [Settings](#settings) |
| `--domain NAME` | set up nginx for `NAME` |
| `--email ADDR` | with `--domain`: get a Let's Encrypt certificate (you agree to the Let's Encrypt terms) |
| `--auth USER` | with `--domain`: an extra nginx login in front of PropMap's own sign-in (rarely needed) |
| `--no-deps` | don't install packages |
| `--no-service` | build and install only (containers, or your own process manager) |
| `--portable` | build for any CPU of this architecture instead of this exact one |
| `--no-selftest` | skip the reference check |

`APP_DIR`, `DATA_DIR` and `SVC_USER` environment variables change the install path, data
path and service user.

## Publishing on a domain

PropMap listens on localhost; a reverse proxy publishes it. The installer can set up nginx:

    sudo ./deploy/install.sh --domain propmap.example.org --email you@example.org --auth admin

- `--domain` writes `/etc/nginx/conf.d/propmap.conf` (`/etc/nginx/http.d/` on Alpine). On
  Arch, it adds `include conf.d/*.conf` to `nginx.conf` first, keeping a backup.
- `--email` requests a certificate with certbot's webroot method (`/var/www/letsencrypt`)
  and installs a renewal hook that reloads nginx. DNS for the domain must already point at
  the server, and port 80 must be reachable from the internet.
- `--auth USER` adds HTTP basic authentication (`/etc/nginx/propmap.htpasswd`). Run it again
  with another user name to add users; delete a line from the file to remove one.
- If firewalld or ufw is active, it opens ports 80 and 443.

### SELinux

On SELinux systems (Fedora, RHEL, Rocky, Alma; enforcing or permissive) the installer:

- restores the default file labels on everything it writes (`/opt/PropMap`,
  `/var/lib/propmap`, `/etc/propmap.env`, the nginx site, the htpasswd file and the ACME
  webroot), so nothing is left with a label from where it was copied;
- labels PropMap's port as a web port (`semanage port -a -t http_port_t -p tcp 8095`) and
  turns on `httpd_can_network_relay`, which lets nginx proxy to web ports only;
- falls back to `httpd_can_network_connect` (nginx may connect to any port) only if
  `semanage` is missing or the port already belongs to another service, and says so.

The service itself runs unconfined under systemd, like other software in `/opt`. To undo
the port label: `semanage port -d -t http_port_t -p tcp 8095`.

Without the installer, start from `deploy/nginx-propmap.conf.example`. Any reverse proxy
works (Caddy, Apache, HAProxy, a Hestia / cPanel proxy template). Allow long requests (a
wide study can take minutes on slow hardware) and uploads of a few MB for imports.

## Accounts

PropMap has its own sign-in page and accounts. Each user has their own locations, settings and
saved studies; station templates are shared. Admins add, edit, disable and remove users from the
account menu (top right) → **Manage users**.

Create the first administrator on the server (it asks for the password):

    sudo propmap-user add NAME --admin

`propmap-user` also lists users, resets a password (`propmap-user password NAME`), sets an email
address, name or callsign (`propmap-user email NAME ADDRESS`, `propmap-user name NAME "Full
Name"`, `propmap-user callsign NAME CALL`), and turns administrator or disabled on and off, for when
nobody can sign in.

Locations are private to the user who made them unless they tick **Shared**: then every user
sees and can edit them, and only the owner or an administrator can unshare or delete them. When a user is
deleted, their shared locations pass to the administrator who deleted them; the rest of their data goes.

### Password reset by email

PropMap sends reset links through a mail server you choose (it has none of its own). In
`/etc/propmap.env` (only root can read it; the installer adds these lines commented out):

    PROPMAP_PUBLIC_URL=https://propmap.example.org   # set by --domain; links point here
    PROPMAP_SMTP_HOST=smtp.example.org
    PROPMAP_SMTP_PORT=587                            # 465 with TLS=ssl
    PROPMAP_SMTP_TLS=starttls                        # starttls, ssl or none
    PROPMAP_SMTP_USER=propmap@example.org
    PROPMAP_SMTP_PASSWORD=...
    PROPMAP_SMTP_FROM="PropMap <propmap@example.org>"

Restart PropMap. The sign-in page then shows **Forgot your password?**: a user enters their name
or email address and gets a link that works once, for an hour. The page answers the same whether or
not the account exists, and sends at most one link per account every 3 minutes. A failed send is
logged (`journalctl -u propmap`). Users without an email address can't reset this way; an administrator
can still set their password. Passwords are stored as scrypt hashes;
sessions last 30 days. Data saved before accounts existed belongs to the first administrator.

Moving from an nginx login (`--auth`, from before accounts existed): copy the htpasswd file to
`/var/lib/propmap/import.htpasswd` (owned by the service user) before upgrading. On first start
its users become administrators and keep their passwords (apr1 and SHA-512 crypt hashes are read, and
re-hashed with scrypt at first sign-in). Then remove the old `/etc/nginx/propmap.htpasswd` and
run the installer again, so nginx stops asking for a second login.

## Docker / Podman

    docker compose up -d                  # builds the image; http://localhost:8095

or by hand:

    docker build -t propmap .
    docker run -d --name propmap -p 8095:8095 -v propmap-data:/data propmap

Data and the terrain cache are in the `/data` volume. Settings are environment variables
(`PROPMAP_MAX_CELLS` etc.; see below). The image is built for any CPU of its architecture,
so it's a few percent slower than a native `install.sh` build. `podman` works with the same
commands.

## Development

    git clone --recurse-submodules https://github.com/AI3I/PropMap.git
    cd PropMap
    ./run.sh                              # http://127.0.0.1:8095
    HOST=0.0.0.0 PORT=9000 ./run.sh

`run.sh` builds the engine and a `.venv` on first run. Data goes to `data/propmap.db` in the
checkout. After changing `core/rfcore.cpp`, run `make -C core`. The reference test is
`.venv/bin/python tests/test_itm_reference.py`.

## Settings

`/etc/propmap.env` (or container environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `PROPMAP_HOST` | `127.0.0.1` | listen address |
| `PROPMAP_PORT` | `8095` | listen port |
| `PROPMAP_DB` | `/var/lib/propmap/propmap.db` | SQLite database (locations, radios, settings) |
| `PROPMAP_TERRAIN_CACHE` | `/var/lib/propmap/terrarium` | terrain tile cache |
| `PROPMAP_MAX_CELLS` | `4000000` | most cells in one study (sets the finest resolution per radius); see [sizing](../README.md#requirements-and-sizing) |
| `PROPMAP_AUTO_CELLS` | `300000` | cells an automatic-resolution study aims for |
| `PROPMAP_SEC_PER_MCELL` | `60` | starting guess of this server's speed (seconds per million cells per site) for the time estimate; PropMap then learns it from its own studies |
| `PROPMAP_MEM_STUDIES` | `12` | studies kept in memory for viewing |
| `PROPMAP_STUDIES` | `studies/` next to the database | where recent and saved studies are stored |
| `PROPMAP_SAVED_STUDIES` | `8` | recent studies kept on disk (so a restart doesn't lose the one on screen) |
| `PROPMAP_SAVED_GB` | `5` | disk budget for those recent studies; saved (named) studies are kept until deleted |
| `PROPMAP_TILE_URL` | AWS Terrain Tiles | terrain source (Terrarium PNG format, `{z}/{x}/{y}`) |

Restart after changes: `sudo systemctl restart propmap` (or `rc-service propmap restart`).

## Upgrading

    cd PropMap && git pull && git submodule update --init
    sudo ./deploy/install.sh

Data in `/var/lib/propmap` and `/etc/propmap.env` are kept. Options given before (such as
`--domain`) don't need repeating unless you want to change them.

### Backups

Everything you've entered is in `/var/lib/propmap/propmap.db`. Copy it while the service is
stopped, or use **Sites → Backup (JSON)** in the interface. The terrain cache can be
deleted at any time; it refills itself.

## Uninstalling

    sudo ./deploy/uninstall.sh            # keeps /var/lib/propmap and /etc/propmap.env
    sudo ./deploy/uninstall.sh --purge    # deletes those and the propmap user too

Certificates and the htpasswd file are left in place.

## Troubleshooting

| Symptom | Check |
|---|---|
| Service won't start | `journalctl -u propmap` (OpenRC: `/var/log/propmap.log`) |
| 502 Bad Gateway from nginx | PropMap not running; on SELinux systems check `ausearch -m avc -ts recent` and the port label (`semanage port -l \| grep http_port_t`) |
| 504 on large studies | raise `proxy_read_timeout`, or lower `PROPMAP_MAX_CELLS` |
| Blank gray map tiles | the browser can't reach the map tile servers |
| "outside the Longley-Rice range" | ITM covers 20 MHz – 20 GHz only |
| First study in a new area is slow | terrain tiles are downloading; later studies use the cache |
| Self-test fails | a compiler problem: try `--portable`, and please open an issue |
