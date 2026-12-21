#!/bin/sh
# Development run: fetch NTIA ITM, build the engine and venv if needed, then serve on HOST:PORT.
#   ./run.sh                       http://127.0.0.1:8095
#   HOST=0.0.0.0 PORT=9000 ./run.sh
set -e
cd "$(dirname "$0")"
ITM_COMMIT=62168e686e8af4a234cf3f8067d80b543a5d52ef
if [ ! -f third_party/itm/include/itm.h ]; then
	if [ -d .git ] && command -v git >/dev/null; then git submodule update --init
	else
		mkdir -p third_party/itm
		curl -fsSL "https://github.com/NTIA/itm/archive/$ITM_COMMIT.tar.gz" | tar -xz -C third_party/itm --strip-components=1
	fi
fi
[ -f core/librfcore.so ] || make -C core
[ -d .venv ] || { python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt; }
exec .venv/bin/uvicorn propmap.server:app --app-dir src --host "${HOST:-127.0.0.1}" --port "${PORT:-8095}"
