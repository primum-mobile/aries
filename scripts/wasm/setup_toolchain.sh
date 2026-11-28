#!/usr/bin/env bash
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Prepare build/wasm for the browser (Pyodide) build. Idempotent: every step is
# skipped when its output is current, so `make web` can call it each time. The
# two extension wheels record a digest of their sources and are rebuilt when
# SWEP/src, the transit kernel or the Pyodide version change.
#
#   build/wasm/.venv-pyodide   pyodide-build + Emscripten cross-build env
#   build/wasm/dist            sweastrology + transit kernel wasm32 wheels
#   build/wasm/wheels          pure-Python extras not in the Pyodide distribution
#   build/wasm/node            the Pyodide runtime (npm) with its package wheels
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
wasm="${ARIES_WASM_DIR:-$repo/build/wasm}"
pyodide_version="${ARIES_PYODIDE_VERSION:-314.0.7}"
host_python="${ARIES_PYODIDE_HOST_PYTHON:-python3.14}"
export npm_config_cache="$wasm/.npm-cache"
mkdir -p "$wasm"

if [[ ! -x "$wasm/.venv-pyodide/bin/pyodide" ]]; then
  echo "Installing pyodide-build ($host_python)"
  "$host_python" -m venv "$wasm/.venv-pyodide"
  "$wasm/.venv-pyodide/bin/pip" install -q pyodide-build
fi
pyodide="$wasm/.venv-pyodide/bin/pyodide"

swe_sources=(swecl.c swedate.c swehel.c swehouse.c swejpl.c swemmoon.c swemplan.c swepcalc.c swepdate.c sweph.c swephlib.c)
kernel_setup="$(
  echo 'from setuptools import Extension, setup'
  printf 'SW = [%s]\n' "$(printf '"%s",' "${swe_sources[@]}")"
  echo 'setup(name="aries-transit-kernel", version="1.0", packages=[],'
  echo '  ext_modules=[Extension("aries.astrology.transit_fast._transit_kernel",'
  echo '    sources=["aries/astrology/transit_fast/_transit_kernel.c"] + ["swep/" + s for s in SW],'
  echo '    include_dirs=["swep"], extra_compile_args=["-O3", "-fvisibility=hidden"])])'
)"
# sha256 of the Pyodide version, extra text and the named files (repo-relative
# names and bytes, so a toolchain shared through ARIES_WASM_DIR stays current).
source_digest() {
  local extra="$1"; shift
  python3 - "$repo" "$pyodide_version" "$extra" "$@" <<'PY'
import hashlib, os, sys
digest = hashlib.sha256("\0".join(sys.argv[2:4]).encode())
for name in sys.argv[4:]:
    with open(name, "rb") as handle:
        digest.update(b"\0" + os.path.relpath(name, sys.argv[1]).encode() + b"\0" + handle.read())
print(digest.hexdigest())
PY
}
swe_digest="$(source_digest "" "$repo"/SWEP/src/*.c "$repo"/SWEP/src/*.h \
  "$repo/SWEP/src/setup.py" "$repo/SWEP/src/pyproject.toml")"
kernel_digest="$(source_digest "$kernel_setup" "$repo/aries/astrology/transit_fast/_transit_kernel.c" \
  "$repo"/SWEP/src/*.c "$repo"/SWEP/src/*.h "$repo/SWEP/src/pyproject.toml")"
# wheel_current NAME DIGEST: exactly one wheel, built from these sources.
wheel_current() {
  local wheels=("$wasm"/dist/"$1"-*.whl)
  [[ ${#wheels[@]} -eq 1 && -f "${wheels[0]}" ]] \
    && [[ "$(cat "$wasm/dist/$1.sources.sha256" 2>/dev/null)" == "$2" ]]
}
swe_current=0
if wheel_current sweastrology "$swe_digest"; then swe_current=1; fi
kernel_current=0
if wheel_current aries_transit_kernel "$kernel_digest"; then kernel_current=1; fi

# The cross-build environment and Emscripten (about 1.7 GB) only build the two
# extension wheels; skip them while both wheels are current.
if [[ $swe_current -eq 0 || $kernel_current -eq 0 ]] \
  && ! "$pyodide" xbuildenv versions 2>/dev/null | grep -q "$pyodide_version"; then
  echo "Installing the Pyodide $pyodide_version cross-build environment and Emscripten"
  # The release index lives on pyodide.github.io; where only github.com is
  # reachable, install the same release asset by URL.
  "$pyodide" xbuildenv install "$pyodide_version" \
    || "$pyodide" xbuildenv install --url \
      "https://github.com/pyodide/pyodide/releases/download/$pyodide_version/xbuildenv-$pyodide_version.tar.bz2"
  "$pyodide" xbuildenv install-emscripten
fi

mkdir -p "$wasm/dist"
if [[ $swe_current -eq 0 ]]; then
  echo "Building sweastrology for wasm32"
  rm -f "$wasm"/dist/sweastrology-*.whl "$wasm/dist/sweastrology.sources.sha256"
  rm -rf "$wasm/swe" && mkdir -p "$wasm/swe"
  cp "$repo"/SWEP/src/*.c "$repo"/SWEP/src/*.h "$repo/SWEP/src/setup.py" "$repo/SWEP/src/pyproject.toml" "$wasm/swe/"
  (cd "$wasm/swe" && "$pyodide" build -o "$wasm/dist")
  printf '%s\n' "$swe_digest" > "$wasm/dist/sweastrology.sources.sha256"
fi
if [[ $kernel_current -eq 0 ]]; then
  echo "Building the transit kernel for wasm32"
  rm -f "$wasm"/dist/aries_transit_kernel-*.whl "$wasm/dist/aries_transit_kernel.sources.sha256"
  tk="$wasm/tk"
  rm -rf "$tk" && mkdir -p "$tk/aries/astrology/transit_fast" "$tk/swep"
  cp "$repo/aries/astrology/transit_fast/_transit_kernel.c" "$tk/aries/astrology/transit_fast/"
  cp "$repo"/SWEP/src/*.c "$repo"/SWEP/src/*.h "$tk/swep/"
  cp "$repo/SWEP/src/pyproject.toml" "$tk/"
  printf '%s\n' "$kernel_setup" > "$tk/setup.py"
  (cd "$tk" && "$pyodide" build -o "$wasm/dist")
  printf '%s\n' "$kernel_digest" > "$wasm/dist/aries_transit_kernel.sources.sha256"
fi

mkdir -p "$wasm/wheels"
for spec in geographiclib==2.1 reportlab==4.5.1 charset-normalizer==3.5.2; do
  name="${spec%%==*}"
  if ! ls "$wasm/wheels/${name//-/_}"-*.whl >/dev/null 2>&1; then
    "$wasm/.venv-pyodide/bin/pip" download -q --no-deps --only-binary=:all: \
      --python-version 3.14 --platform any "$spec" -d "$wasm/wheels"
  fi
done

if [[ ! -f "$wasm/node/node_modules/pyodide/package.json" ]] \
  || ! grep -q "\"version\": \"$pyodide_version\"" "$wasm/node/node_modules/pyodide/package.json"; then
  echo "Installing the Pyodide $pyodide_version runtime"
  mkdir -p "$wasm/node"
  [[ -f "$wasm/node/package.json" ]] || (cd "$wasm/node" && npm init -y >/dev/null)
  (cd "$wasm/node" && npm install --no-audit --no-fund "pyodide@$pyodide_version" >/dev/null)
fi
echo "WASM toolchain ready in $wasm"
