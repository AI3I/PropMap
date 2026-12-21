#!/usr/bin/env bash
# Install or upgrade PropMap as a systemd service.
#   sudo ./deploy/install.sh
# Re-running upgrades in place; saved locations, radios and the terrain cache
# in /var/lib/propmap are kept.
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="${APP_DIR:-/opt/PropMap}"
DATA_DIR="${DATA_DIR:-/var/lib/propmap}"
SVC_USER="${SVC_USER:-propmap}"

log() { printf '==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo)"
for t in g++ make python3 rsync; do
  command -v "$t" >/dev/null || die "$t not found (Debian: apt install g++ make python3-venv rsync; RHEL: dnf install gcc-c++ make python3 rsync)"
done
python3 -c 'import venv' 2>/dev/null || die "python3 venv module missing (Debian: apt install python3-venv)"
[ -f "$SRC/third_party/itm/include/itm.h" ] || die "ITM sources missing: run 'git submodule update --init' in $SRC"

if ! id "$SVC_USER" >/dev/null 2>&1; then
  log "creating system user $SVC_USER"
  useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$SVC_USER"
fi

log "copying to $APP_DIR"
mkdir -p "$APP_DIR" "$DATA_DIR"
rsync -a --delete --exclude .git --exclude .venv --exclude data --exclude core/build --exclude 'core/*.so' \
  --exclude __pycache__ "$SRC/" "$APP_DIR/"

log "building engine (NTIA ITM + rfcore)"
make -s -C "$APP_DIR/core"

log "python environment"
[ -x "$APP_DIR/.venv/bin/python" ] || python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install -q --upgrade pip
"$APP_DIR/.venv/bin/pip" install -q -r "$APP_DIR/requirements.txt"

chown -R "$SVC_USER:$SVC_USER" "$DATA_DIR"

log "self-test against NTIA reference vectors"
"$APP_DIR/.venv/bin/python" "$APP_DIR/tests/test_itm_reference.py"

log "systemd unit"
install -m 0644 "$APP_DIR/deploy/propmap.service" /etc/systemd/system/propmap.service
systemctl daemon-reload
systemctl enable propmap.service >/dev/null
systemctl restart propmap.service
sleep 2
systemctl --no-pager --lines=0 status propmap.service || die "service failed to start: journalctl -u propmap"

. /etc/propmap.env 2>/dev/null || true
log "PropMap is listening on ${PROPMAP_HOST:-127.0.0.1}:${PROPMAP_PORT:-8095}"
log "to publish on 80/443, see deploy/nginx-propmap.conf.example"
