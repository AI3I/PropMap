# PropMap container image.
#   docker build -t propmap .
#   docker run -d -p 8095:8095 -v propmap-data:/data propmap
# Saved data and the terrain cache live in the /data volume.
FROM python:3.13-slim AS build
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends g++ make curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY third_party third_party
COPY core core
ARG ITM_COMMIT=62168e686e8af4a234cf3f8067d80b543a5d52ef
# A plain "git clone" (without --recurse-submodules) leaves third_party/itm empty: fetch it.
RUN [ -f third_party/itm/include/itm.h ] || { mkdir -p third_party/itm && curl -fsSL https://github.com/NTIA/itm/archive/$ITM_COMMIT.tar.gz | tar -xz -C third_party/itm --strip-components=1; }
# Portable build: the image runs on any CPU of its architecture.
RUN make -s -C core ARCHFLAGS= && rm -rf core/build
COPY requirements.txt .
RUN python -m venv /venv && /venv/bin/pip install -q --no-cache-dir -r requirements.txt
# Check the engine against NTIA's reference results; a bad build stops here.
COPY src src
COPY tests tests
RUN PROPMAP_LIB=/app/core/librfcore.so /venv/bin/python tests/test_itm_reference.py

FROM python:3.13-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --home-dir /data --shell /usr/sbin/nologin propmap && mkdir -p /data && chown propmap:propmap /data
COPY --from=build /venv /venv
COPY --from=build /app/core/librfcore.so /app/core/librfcore.so
COPY src /app/src
COPY third_party/itm/LICENSE.md /app/third_party/itm/LICENSE.md
ENV PROPMAP_DB=/data/propmap.db \
    PROPMAP_TERRAIN_CACHE=/data/terrarium \
    PROPMAP_LIB=/app/core/librfcore.so \
    PYTHONUNBUFFERED=1
USER propmap
VOLUME /data
EXPOSE 8095
HEALTHCHECK --interval=60s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8095/api/version')"
CMD ["/venv/bin/uvicorn", "propmap.server:app", "--app-dir", "/app/src", "--host", "0.0.0.0", "--port", "8095", "--proxy-headers"]
