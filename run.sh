#!/bin/sh
# Development run: build the engine and venv if needed, then serve on HOST:PORT.
set -e
cd "$(dirname "$0")"
[ -f third_party/itm/include/itm.h ] || git submodule update --init
[ -f core/librfcore.so ] || make -C core
[ -d .venv ] || { python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt; }
exec .venv/bin/uvicorn propmap.server:app --app-dir src --host "${HOST:-127.0.0.1}" --port "${PORT:-8095}"
