#!/usr/bin/env bash
# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

arch="${1:-${ARCHFLAGS:-x86_64}}"
deployment_target="${MACOSX_DEPLOYMENT_TARGET:-10.13}"
# Needs setuptools: default to the project venv, not the system python3.
python_bin="${PYTHON_BIN:-webapp/.venv/bin/python}"

case "${python_bin}" in
    /*)
        ;;
    */*)
        python_bin="${repo_root}/${python_bin}"
        ;;
    *)
        python_bin="$(command -v "${python_bin}")"
        ;;
esac

ext_suffix="$("${python_bin}" - <<'PY'
import sysconfig
print(sysconfig.get_config_var("EXT_SUFFIX") or ".so")
PY
)"

case "${arch}" in
    x86_64|arm64)
        export ARCHFLAGS="-arch ${arch}"
        ;;
    universal)
        export ARCHFLAGS="-arch x86_64 -arch arm64"
        deployment_target="${MACOSX_DEPLOYMENT_TARGET:-11.0}"
        ;;
    *)
        echo "Usage: $0 [x86_64|arm64|universal]" >&2
        exit 2
        ;;
esac

export MACOSX_DEPLOYMENT_TARGET="${deployment_target}"

# Compile sweastrology and the transit kernel only when a source changed or the
# existing build came from another interpreter, architecture or deployment
# target (per-output receipts; webapp/daemon/dev_runtime.py ensure_native). The
# x86_64 and arm64 packaging venvs share one output name per ABI, so switching
# architecture rebuilds, and every rebuild still passes --force.
cd "${repo_root}"
"${python_bin}" -m webapp.daemon.dev_runtime --native

# PyInstaller's daemon spec loads the extension from the repo root so each
# Python ABI gets a stable import path regardless of where setuptools wrote it.
ln -sf "SWEP/src/sweastrology${ext_suffix}" "${repo_root}/sweastrology${ext_suffix}"
