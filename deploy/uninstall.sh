#!/bin/sh
# Remove PropMap installed by deploy/install.sh.
#   sudo ./deploy/uninstall.sh            # keeps saved data in /var/lib/propmap
#   sudo ./deploy/uninstall.sh --purge    # also deletes saved data, terrain cache, settings and the user
set -eu
APP_DIR=${APP_DIR:-/opt/PropMap}
DATA_DIR=${DATA_DIR:-/var/lib/propmap}
SVC_USER=${SVC_USER:-propmap}
PURGE=0
[ "${1:-}" = "--purge" ] && PURGE=1
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
log() { printf '==> %s\n' "$*"; }

if [ -f /etc/systemd/system/propmap.service ]; then
	log "removing systemd service"
	systemctl disable --now propmap.service 2>/dev/null || true
	rm -f /etc/systemd/system/propmap.service
	systemctl daemon-reload
fi
if [ -f /etc/init.d/propmap ] && command -v rc-service >/dev/null 2>&1; then
	log "removing OpenRC service"
	rc-service propmap stop 2>/dev/null || true
	rc-update del propmap default 2>/dev/null || true
	rm -f /etc/init.d/propmap
fi
for c in /etc/nginx/conf.d/propmap.conf /etc/nginx/http.d/propmap.conf; do
	if [ -f "$c" ]; then
		log "removing nginx site $c (the certificate and /etc/nginx/propmap.htpasswd are left in place)"
		rm -f "$c"
		nginx -t >/dev/null 2>&1 && { nginx -s reload 2>/dev/null || true; }
	fi
done
log "removing $APP_DIR"
rm -rf "$APP_DIR"
if [ $PURGE -eq 1 ]; then
	log "purging $DATA_DIR, /etc/propmap.env and user $SVC_USER"
	rm -rf "$DATA_DIR" /etc/propmap.env /var/log/propmap.log
	if id "$SVC_USER" >/dev/null 2>&1; then
		userdel "$SVC_USER" 2>/dev/null || deluser "$SVC_USER" 2>/dev/null || true
	fi
else
	log "kept $DATA_DIR and /etc/propmap.env (use --purge to delete them)"
fi
log "done"
