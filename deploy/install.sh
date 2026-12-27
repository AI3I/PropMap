#!/bin/sh
# PropMap installer: build the engine, install the service, and (optionally) publish it
# behind nginx with a Let's Encrypt certificate and a login.
#
#   sudo ./deploy/install.sh                       # service on 127.0.0.1:8095
#   sudo ./deploy/install.sh --domain propmap.example.org --email you@example.org --auth admin
#
# Re-run to upgrade: saved locations, radios and the terrain cache are kept.
# Supported: Debian / Ubuntu, Fedora / RHEL / Rocky / AlmaLinux,
# openSUSE, Arch, Alpine. systemd or OpenRC; no init system works with --no-service.
# Run with --help for every option.
set -eu

SRC=$(cd "$(dirname "$0")/.." && pwd)
APP_DIR=${APP_DIR:-/opt/PropMap}
DATA_DIR=${DATA_DIR:-/var/lib/propmap}
SVC_USER=${SVC_USER:-propmap}
ENV_FILE=/etc/propmap.env
ITM_COMMIT=62168e686e8af4a234cf3f8067d80b543a5d52ef     # NTIA/itm, as pinned by the submodule

HOST=""; PORT=""; MAX_CELLS=""; DOMAIN=""; EMAIL=""; AUTH_USER=""
DEPS=1; SERVICE=1; PORTABLE=0; SELFTEST=1

log()  { printf '\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
selinux_on() { have getenforce && [ "$(getenforce 2>/dev/null)" != Disabled ]; }
relabel() { selinux_on && have restorecon && restorecon -RF "$@" 2>/dev/null || true; }

usage() {
	cat <<'EOF'
Usage: sudo ./deploy/install.sh [options]

Service
  --host ADDR         listen address (default 127.0.0.1; use 0.0.0.0 without a proxy)
  --port N            listen port (default 8095)
  --max-cells N       cap on cells per study (default 4000000)
  --no-service        build and install only; don't set up systemd / OpenRC
  --no-deps           don't install system packages (they must already be present)
  --portable          build for any CPU of this architecture (not just this one)
  --no-selftest       skip the check against NTIA's reference results

Publishing (nginx in front of PropMap)
  --domain NAME       set up nginx for NAME (HTTP, or HTTPS with --email)
  --email ADDR        get a Let's Encrypt certificate for --domain; you agree to the
                      Let's Encrypt terms. DNS for NAME must already point here.
  --auth USER         require a login; you'll be asked for USER's password

Environment: APP_DIR (/opt/PropMap), DATA_DIR (/var/lib/propmap), SVC_USER (propmap)
EOF
	exit 0
}

while [ $# -gt 0 ]; do
	case $1 in
		--host) HOST=$2; shift 2 ;;
		--port) PORT=$2; shift 2 ;;
		--max-cells) MAX_CELLS=$2; shift 2 ;;
		--domain) DOMAIN=$2; shift 2 ;;
		--email) EMAIL=$2; shift 2 ;;
		--auth) AUTH_USER=$2; shift 2 ;;
		--no-deps) DEPS=0; shift ;;
		--no-service) SERVICE=0; shift ;;
		--portable) PORTABLE=1; shift ;;
		--no-selftest) SELFTEST=0; shift ;;
		-h|--help) usage ;;
		*) die "unknown option: $1 (see --help)" ;;
	esac
done
[ "$(id -u)" -eq 0 ] || die "run as root (sudo $0)"
[ -z "$EMAIL" ] || [ -n "$DOMAIN" ] || die "--email needs --domain"
[ -z "$AUTH_USER" ] || [ -n "$DOMAIN" ] || die "--auth needs --domain (the login is done by nginx)"

# ---------------------------------------------------------------- distribution
[ -r /etc/os-release ] && . /etc/os-release
DISTRO="${ID:-unknown} ${ID_LIKE:-}"
PKG=""
for pm in apt-get dnf yum zypper pacman apk; do have $pm && { PKG=$pm; break; }; done
log "system: ${PRETTY_NAME:-unknown} ($(uname -m)), package manager: ${PKG:-none}"

pkg_install() {   # pkg_install name...  (names already mapped for this package manager)
	[ $# -gt 0 ] || return 0
	log "installing packages: $*"
	case $PKG in
		apt-get) DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" ;;
		dnf|yum) $PKG install -y -q "$@" ;;
		zypper)  zypper --non-interactive --quiet install --no-recommends "$@" ;;
		pacman)  pacman -Sy --noconfirm --needed "$@" ;;
		apk)     apk add --quiet "$@" ;;
		*) die "no supported package manager; install these yourself: $*" ;;
	esac
}

# Build + runtime packages per package manager.
case $PKG in
	apt-get) BUILD_PKGS="g++ make python3 python3-venv rsync ca-certificates curl openssl" ;;
	dnf|yum) BUILD_PKGS="gcc-c++ make python3 rsync ca-certificates curl openssl" ;;
	zypper)  BUILD_PKGS="gcc-c++ make python3 rsync ca-certificates curl openssl" ;;
	pacman)  BUILD_PKGS="gcc make python rsync ca-certificates curl openssl" ;;
	apk)     BUILD_PKGS="g++ make python3 rsync ca-certificates curl openssl" ;;
	*)       BUILD_PKGS="" ;;
esac
WEB_PKGS="nginx"
if [ -n "$EMAIL" ]; then
	case $PKG in
		dnf|yum) WEB_PKGS="nginx certbot" ;;
		zypper)  WEB_PKGS="nginx python3-certbot" ;;
		*)       WEB_PKGS="nginx certbot" ;;
	esac
fi

# Skip tools that are already there (e.g. RHEL's curl-minimal conflicts with curl).
NEED=""
for p in $BUILD_PKGS; do
	case $p in
		curl|openssl|rsync|make) have $p || NEED="$NEED $p" ;;
		ca-certificates) [ -e /etc/ssl/certs/ca-certificates.crt ] || [ -e /etc/pki/tls/certs/ca-bundle.crt ] || [ -e /etc/ssl/ca-bundle.pem ] || NEED="$NEED $p" ;;
		*) NEED="$NEED $p" ;;
	esac
done
BUILD_PKGS=$NEED

if [ $DEPS -eq 1 ]; then
	pkg_install $BUILD_PKGS
	if selinux_on && [ -n "$DOMAIN" ] && ! have semanage; then
		case $PKG in dnf|yum) pkg_install policycoreutils-python-utils || true ;; zypper) pkg_install policycoreutils-python-utils || true ;; esac
	fi
	if [ -n "$DOMAIN" ]; then
		# certbot lives in EPEL on RHEL-family systems
		case $DISTRO in *rhel*|*centos*|*rocky*|*almalinux*)
			if [ -n "$EMAIL" ] && ! $PKG -q list certbot >/dev/null 2>&1; then pkg_install epel-release || warn "could not enable EPEL; install certbot yourself"; fi ;;
		esac
		pkg_install $WEB_PKGS
	fi
fi
for t in make rsync openssl; do have $t || die "$t not found (install it, or drop --no-deps)"; done
have g++ || have c++ || die "a C++ compiler (g++) is needed"

# Python 3.10 or newer: the system one, or a newer side-by-side version.
PY=""
for p in python3 python3.14 python3.13 python3.12 python3.11 python3.10; do
	if have $p && $p -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then PY=$(command -v $p); break; fi
done
if [ -z "$PY" ] && [ $DEPS -eq 1 ]; then
	case $PKG in
		zypper)  pkg_install python311 && PY=$(command -v python3.11 || true) ;;
		dnf|yum) pkg_install python3.11 && PY=$(command -v python3.11 || true) ;;
	esac
fi
[ -n "$PY" ] || die "Python 3.10 or newer is needed ($(python3 --version 2>&1 || echo none) found)"
"$PY" -c 'import venv, ensurepip' 2>/dev/null || {
	[ $DEPS -eq 1 ] && case $PKG in apk) pkg_install py3-pip ;; apt-get) pkg_install python3-venv ;; esac
	"$PY" -c 'import venv, ensurepip' 2>/dev/null || die "$PY cannot create virtual environments (install its venv / pip package)"
}
log "python: $PY ($("$PY" --version 2>&1))"

# ---------------------------------------------------------------- sources
if [ ! -f "$SRC/third_party/itm/include/itm.h" ]; then
	if [ -d "$SRC/.git" ] && have git; then
		log "fetching NTIA ITM (git submodule)"
		git -C "$SRC" submodule update --init
	else
		log "fetching NTIA ITM $ITM_COMMIT"
		mkdir -p "$SRC/third_party/itm"
		curl -fsSL "https://github.com/NTIA/itm/archive/$ITM_COMMIT.tar.gz" | tar -xz -C "$SRC/third_party/itm" --strip-components=1
	fi
fi
[ -f "$SRC/third_party/itm/include/itm.h" ] || die "NTIA ITM sources are missing from third_party/itm"

# ---------------------------------------------------------------- user + files
if ! id "$SVC_USER" >/dev/null 2>&1; then
	log "creating system user $SVC_USER"
	if have useradd; then
		useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$SVC_USER" 2>/dev/null \
			|| useradd -r -d "$DATA_DIR" -s /sbin/nologin "$SVC_USER"
	else   # busybox (Alpine)
		addgroup -S "$SVC_USER" 2>/dev/null || true
		adduser -S -D -H -h "$DATA_DIR" -s /sbin/nologin -G "$SVC_USER" "$SVC_USER"
	fi
fi

log "copying to $APP_DIR"
mkdir -p "$APP_DIR" "$DATA_DIR"
rsync -a --delete --exclude .git --exclude .venv --exclude data --exclude core/build --exclude 'core/*.so' \
	--exclude __pycache__ "$SRC/" "$APP_DIR/"

log "building the engine (NTIA ITM + rfcore, OpenMP)"
if [ $PORTABLE -eq 1 ]; then make -s -C "$APP_DIR/core" ARCHFLAGS=; else make -s -C "$APP_DIR/core"; fi

log "python environment"
if [ -x "$APP_DIR/.venv/bin/python" ] && ! "$APP_DIR/.venv/bin/python" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
	rm -rf "$APP_DIR/.venv"
fi
[ -x "$APP_DIR/.venv/bin/python" ] || "$PY" -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install -q --disable-pip-version-check --upgrade pip
"$APP_DIR/.venv/bin/pip" install -q --disable-pip-version-check -r "$APP_DIR/requirements.txt"

chown -R "$SVC_USER:$SVC_USER" "$DATA_DIR"

if [ $SELFTEST -eq 1 ]; then
	log "self-test against NTIA's reference results"
	"$APP_DIR/.venv/bin/python" "$APP_DIR/tests/test_itm_reference.py"
fi

# ---------------------------------------------------------------- settings
if [ ! -f "$ENV_FILE" ]; then
	log "writing $ENV_FILE"
	cat >"$ENV_FILE" <<EOF
# PropMap settings (read by the service at start). See docs/INSTALL.md.
PROPMAP_HOST=${HOST:-127.0.0.1}
PROPMAP_PORT=${PORT:-8095}
PROPMAP_DB=$DATA_DIR/propmap.db
PROPMAP_TERRAIN_CACHE=$DATA_DIR/terrarium
EOF
	[ -n "$MAX_CELLS" ] && printf '# Cells per study; lower = faster on slow hardware.\nPROPMAP_MAX_CELLS=%s\n' "$MAX_CELLS" >>"$ENV_FILE"
else
	set_env() { if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else echo "$1=$2" >>"$ENV_FILE"; fi; }
	[ -n "$HOST" ] && set_env PROPMAP_HOST "$HOST"
	[ -n "$PORT" ] && set_env PROPMAP_PORT "$PORT"
	[ -n "$MAX_CELLS" ] && set_env PROPMAP_MAX_CELLS "$MAX_CELLS"
fi
# Password-reset emails need the public address (links point there) and a mail server (yours to fill in).
if [ -n "$DOMAIN" ] && ! grep -q '^PROPMAP_PUBLIC_URL=' "$ENV_FILE"; then
	if [ -n "$EMAIL" ] || [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then scheme=https; else scheme=http; fi
	echo "PROPMAP_PUBLIC_URL=$scheme://$DOMAIN" >>"$ENV_FILE"
fi
if ! grep -q 'PROPMAP_SMTP_HOST' "$ENV_FILE"; then
	cat >>"$ENV_FILE" <<'EOF'
# Password reset by email: fill these in and restart (see docs/INSTALL.md, Accounts).
#PROPMAP_SMTP_HOST=smtp.example.org
#PROPMAP_SMTP_PORT=587
#PROPMAP_SMTP_TLS=starttls
#PROPMAP_SMTP_USER=propmap@example.org
#PROPMAP_SMTP_PASSWORD=
#PROPMAP_SMTP_FROM="PropMap <propmap@example.org>"
EOF
fi
chmod 600 "$ENV_FILE"   # may hold the mail password; only root (systemd, OpenRC, propmap-user) reads it
relabel "$APP_DIR" "$DATA_DIR" "$ENV_FILE"
. "$ENV_FILE"
LISTEN_HOST=${PROPMAP_HOST:-127.0.0.1}; LISTEN_PORT=${PROPMAP_PORT:-8095}

# ---------------------------------------------------------------- service
INIT=none
if [ $SERVICE -eq 1 ]; then
	if [ -d /run/systemd/system ]; then INIT=systemd
	elif have openrc-run; then INIT=openrc
	else warn "no systemd or OpenRC found: not installing a service (see docs/INSTALL.md to run it yourself)"; fi
fi
# propmap-user: manage accounts from the shell (run as root; works as the service user on its data)
cat >/usr/local/bin/propmap-user <<EOF
#!/bin/sh
# Manage PropMap accounts. Written by deploy/install.sh.
[ "\$(id -u)" = 0 ] || { echo "run it as root (sudo propmap-user ...)" >&2; exit 1; }
set -a; . $ENV_FILE; set +a
cd /
exec runuser -u $SVC_USER -- env PYTHONPATH=$APP_DIR/src $APP_DIR/.venv/bin/python -m propmap.users "\$@"
EOF
chmod 755 /usr/local/bin/propmap-user

case $INIT in
	systemd)
		log "systemd unit propmap.service"
		sed -e "s|/opt/PropMap|$APP_DIR|g" -e "s|/var/lib/propmap|$DATA_DIR|g" \
			-e "s|^User=.*|User=$SVC_USER|" -e "s|^Group=.*|Group=$SVC_USER|" \
			"$APP_DIR/deploy/propmap.service" >/etc/systemd/system/propmap.service
		systemctl daemon-reload
		systemctl enable propmap.service >/dev/null 2>&1
		systemctl restart propmap.service
		;;
	openrc)
		log "OpenRC service propmap"
		sed -e "s|/opt/PropMap|$APP_DIR|g" -e "s|/var/lib/propmap|$DATA_DIR|g" -e "s|^command_user=.*|command_user=\"$SVC_USER:$SVC_USER\"|" \
			"$APP_DIR/deploy/propmap.openrc" >/etc/init.d/propmap
		chmod 755 /etc/init.d/propmap
		rc-update add propmap default >/dev/null 2>&1 || true
		rc-service propmap restart >/dev/null 2>&1 || rc-service propmap start
		;;
esac
if [ "$INIT" != none ]; then
	i=0
	until curl -fs -o /dev/null "http://$( [ "$LISTEN_HOST" = 0.0.0.0 ] && echo 127.0.0.1 || echo "$LISTEN_HOST"):$LISTEN_PORT/api/version"; do
		i=$((i + 1)); [ $i -lt 30 ] || die "PropMap did not start; see: $( [ $INIT = systemd ] && echo 'journalctl -u propmap' || echo '/var/log/propmap.log')"
		sleep 1
	done
	log "PropMap is running on $LISTEN_HOST:$LISTEN_PORT"
fi

# ---------------------------------------------------------------- nginx
if [ -n "$DOMAIN" ]; then
	have nginx || die "nginx is not installed (drop --no-deps, or install it)"
	if [ -d /etc/nginx/http.d ]; then CONF=/etc/nginx/http.d/propmap.conf          # Alpine
	else
		CONF=/etc/nginx/conf.d/propmap.conf
		mkdir -p /etc/nginx/conf.d
		if ! grep -Eq 'include[[:space:]]+(/etc/nginx/)?conf\.d/\*\.conf' /etc/nginx/nginx.conf; then   # e.g. Arch
			log "adding 'include conf.d/*.conf' to /etc/nginx/nginx.conf (backup: nginx.conf.propmap.bkp)"
			cp -p /etc/nginx/nginx.conf /etc/nginx/nginx.conf.propmap.bkp
			sed -i '0,/^[[:space:]]*http[[:space:]]*{/s//&\n    include \/etc\/nginx\/conf.d\/*.conf;/' /etc/nginx/nginx.conf
		fi
	fi
	WEBROOT=/var/www/letsencrypt
	mkdir -p "$WEBROOT"
	NGX_GROUP=$(for g in www-data nginx http; do grep -q "^$g:" /etc/group && { echo $g; break; }; done)
	UPSTREAM="http://$( [ "$LISTEN_HOST" = 0.0.0.0 ] && echo 127.0.0.1 || echo "$LISTEN_HOST"):$LISTEN_PORT"

	AUTH_CONF=""
	if [ -z "$AUTH_USER" ] && [ -s /etc/nginx/propmap.htpasswd ]; then   # keep a login set up earlier
		AUTH_CONF="    auth_basic \"PropMap\";
    auth_basic_user_file /etc/nginx/propmap.htpasswd;"
	fi
	if [ -n "$AUTH_USER" ]; then
		HTPASSWD=/etc/nginx/propmap.htpasswd
		if [ -t 0 ]; then
			stty -echo; printf 'Password for %s: ' "$AUTH_USER"; read -r P1; printf '\nAgain: '; read -r P2; stty echo; echo
		else
			read -r P1; P2=$P1   # piped in: one line
		fi
		[ -n "$P1" ] && [ "$P1" = "$P2" ] || die "passwords were empty or did not match"
		HASH=$(printf '%s' "$P1" | openssl passwd -apr1 -stdin); unset P1 P2
		touch "$HTPASSWD"; grep -v "^$AUTH_USER:" "$HTPASSWD" >"$HTPASSWD.new" || true
		echo "$AUTH_USER:$HASH" >>"$HTPASSWD.new"; mv "$HTPASSWD.new" "$HTPASSWD"
		chown "root:${NGX_GROUP:-root}" "$HTPASSWD"; chmod 640 "$HTPASSWD"
		AUTH_CONF="    auth_basic \"PropMap\";
    auth_basic_user_file $HTPASSWD;"
		log "login enabled for $AUTH_USER ($HTPASSWD)"
	fi

	PROXY="    client_max_body_size 10m;          # CSV / JSON imports

    location / {
        proxy_pass $UPSTREAM;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header Authorization \"\";
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 600s;       # wide studies on slow hardware
        proxy_send_timeout 600s;
    }"
	ACME="    location ^~ /.well-known/acme-challenge/ {
        root $WEBROOT;
        auth_basic off;   # Let's Encrypt must reach this without the login
    }"
	write_http_only() {
		cat >"$CONF" <<EOF
# PropMap ($DOMAIN), written by deploy/install.sh
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

$ACME

$AUTH_CONF
$PROXY
}
EOF
	}
	# SELinux: let nginx reach PropMap's port, and nothing more. Label the port as a web
	# port (http_port_t) and allow relaying to web ports; fall back to the broader
	# httpd_can_network_connect if semanage is unavailable or the port belongs to
	# another service (never retype someone else's port).
	if selinux_on; then
		PORT_TYPE=""
		# (generic catch-all ranges like unreserved_port_t don't count as taken)
		have semanage && PORT_TYPE=$(semanage port -l 2>/dev/null | awk -v p="$LISTEN_PORT" '$2 == "tcp" && $1 !~ /^(unreserved|ephemeral|reserved|hi_reserved)_port_t$/ {
			for (i = 3; i <= NF; i++) { gsub(",", "", $i); split($i, r, "-");
				if ((r[2] == "" && r[1] == p) || (r[2] != "" && p + 0 >= r[1] + 0 && p + 0 <= r[2] + 0)) { print $1; exit } } }')
		if have semanage && { [ -z "$PORT_TYPE" ] || [ "$PORT_TYPE" = http_port_t ]; }; then
			if [ -z "$PORT_TYPE" ]; then
				semanage port -a -t http_port_t -p tcp "$LISTEN_PORT" && log "SELinux: labeled tcp/$LISTEN_PORT as http_port_t"
			fi
			setsebool -P httpd_can_network_relay 1 && log "SELinux: httpd_can_network_relay on (nginx may proxy to web ports only)"
		else
			if have semanage; then warn "SELinux: tcp/$LISTEN_PORT belongs to $PORT_TYPE; leaving it alone"
			else warn "SELinux: semanage not found"; fi
			log "SELinux: httpd_can_network_connect on (nginx may proxy to any port)"
			setsebool -P httpd_can_network_connect 1 || warn "setsebool failed"
		fi
	fi
	# open the firewall for web traffic if one is running
	if have firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
		firewall-cmd -q --permanent --add-service=http --add-service=https && firewall-cmd -q --reload
	elif have ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
		ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
	fi

	nginx_reload() {
		relabel "$CONF" "$WEBROOT" ${HTPASSWD:+"$HTPASSWD"}
		nginx -t 2>&1 | tail -1
		if [ $INIT = systemd ]; then systemctl enable nginx >/dev/null 2>&1; systemctl reload nginx 2>/dev/null || systemctl restart nginx
		elif [ $INIT = openrc ]; then rc-update add nginx default >/dev/null 2>&1; rc-service nginx reload 2>/dev/null || rc-service nginx start
		else nginx -s reload 2>/dev/null || warn "start nginx yourself"; fi
	}

	CERT=/etc/letsencrypt/live/$DOMAIN/fullchain.pem
	write_http_only; nginx_reload
	if [ -n "$EMAIL" ] && [ ! -f "$CERT" ]; then
		have certbot || die "certbot is not installed"
		log "requesting a Let's Encrypt certificate for $DOMAIN"
		certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --email "$EMAIL" --agree-tos --non-interactive \
			|| die "certificate request failed: check that $DOMAIN points to this server and port 80 is reachable"
	fi
	if [ -f "$CERT" ]; then
		cat >"$CONF" <<EOF
# PropMap ($DOMAIN), written by deploy/install.sh
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

$ACME

    location / {
        return 301 https://\$host\$request_uri;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name $DOMAIN;

    ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;

$AUTH_CONF
$PROXY
}
EOF
		mkdir -p /etc/letsencrypt/renewal-hooks/deploy
		printf '#!/bin/sh\n# Load renewed certificates into nginx.\nnginx -s reload\n' >/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
		chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
		nginx_reload
		log "published at https://$DOMAIN"
	else
		log "published at http://$DOMAIN (add --email to get a certificate)"
	fi
fi

[ "$INIT" = none ] && [ $SERVICE -eq 1 ] && log "start it with: sudo -u $SVC_USER sh -c '. $ENV_FILE; export PROPMAP_DB PROPMAP_TERRAIN_CACHE PROPMAP_MAX_CELLS; $APP_DIR/.venv/bin/uvicorn propmap.server:app --app-dir $APP_DIR/src --host $LISTEN_HOST --port $LISTEN_PORT'"
log "done"
