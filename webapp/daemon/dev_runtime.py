# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Build prerequisites that run only when their inputs changed.

Shared by the source-only native smoke (``make run``), ``make check`` and the
packaging steps: pip requirements, the native extensions and the Tauri dev
resource stages each keep a receipt. Never builds a packaged sidecar.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import platform
from pathlib import Path
import subprocess
import sys
import sysconfig


ROOT = Path(__file__).resolve().parents[2]
# Ignored and removed by `make clean`, which then forces one rebuild.
NATIVE_RECEIPTS = Path("build/native-receipts")
PIP_RECEIPT = ".aries-pip-receipts.json"
NATIVE_PROBE = "import sweastrology; from aries.astrology.transit_fast import _transit_kernel"


def native_builds(root: Path):
    suffix = sysconfig.get_config_var("EXT_SUFFIX")
    swe = root / "SWEP/src"
    shared = [*swe.glob("*.c"), *swe.glob("*.h")]
    kernel = root / "aries/astrology/transit_fast"
    return (
        (swe / f"sweastrology{suffix}", [*shared, swe / "setup.py"],
         swe, ["setup.py", "build_ext", "--inplace", "--force"]),
        (kernel / f"_transit_kernel{suffix}",
         [*shared, *kernel.glob("*.c"), *kernel.glob("*.h"), *kernel.glob("*.pyx"),
          *kernel.glob("*.pxd"), root / "scripts/build_transit_kernel.py"],
         root, ["scripts/build_transit_kernel.py", "build_ext", "--inplace", "--force"]),
    )


def needs_native_build(output: Path, inputs: list[Path]) -> bool:
    return not output.is_file() or any(
        source.stat().st_mtime_ns > output.stat().st_mtime_ns for source in inputs
    )


def native_configuration() -> list[str]:
    return [sys.executable, sys.version, platform.machine(),
            *[os.environ.get(key, "") for key in
              ("CC", "CFLAGS", "ARCHFLAGS", "MACOSX_DEPLOYMENT_TARGET")]]


def ensure_native(root: Path = ROOT) -> None:
    """Only compile absent, changed, or ABI/architecture-incompatible extensions.

    The arm64 and Intel packaging venvs share one output path per ABI suffix
    (both write ``*.cpython-313-darwin.so``), so each output keeps a receipt of
    the interpreter, architecture and compiler settings that built it, and a
    missing receipt rebuilds. A rebuild passes ``--force`` because setuptools
    shares ``build/temp.*`` between those architectures.
    """
    configuration = native_configuration()
    receipts = root / NATIVE_RECEIPTS
    env = os.environ.copy()
    env["PYTHONPATH"] = os.pathsep.join(
        [str(root / "SWEP/src"), str(root), env.get("PYTHONPATH", "")]
    )
    probe = subprocess.run([sys.executable, "-c", NATIVE_PROBE], cwd=root, env=env,
                           capture_output=True)
    for output, inputs, cwd, arguments in native_builds(root):
        receipt = receipts / f"{output.name}.json"
        try:
            previous = json.loads(receipt.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            previous = None
        if (probe.returncode == 0 and previous == configuration
                and not needs_native_build(output, inputs)):
            continue
        if importlib.util.find_spec("setuptools") is None:
            subprocess.run([sys.executable, "-m", "pip", "install", "setuptools"], check=True)
        receipt.unlink(missing_ok=True)
        subprocess.run([sys.executable, *arguments], cwd=cwd, env=env, check=True)
        receipts.mkdir(parents=True, exist_ok=True)
        receipt.write_text(json.dumps(configuration), encoding="utf-8")
    subprocess.run([sys.executable, "-c", NATIVE_PROBE], cwd=root, env=env, check=True)


def requirement_files(arguments: list[str]) -> tuple[list[Path], list[Path]]:
    """Return (``-r`` files named in *arguments*, every file pip will read)."""
    top: list[Path] = []
    pending: list[Path] = []
    flags = {"-r": True, "--requirement": True, "-c": False, "--constraint": False}
    for index, argument in enumerate(arguments[:-1]):
        if argument in flags:
            path = Path(arguments[index + 1]).resolve()
            pending.append(path)
            if flags[argument]:
                top.append(path)
    seen: list[Path] = []
    while pending:
        path = pending.pop(0)
        if path in seen:
            continue
        seen.append(path)
        for line in path.read_text(encoding="utf-8").splitlines():
            words = line.split("#", 1)[0].split()
            if len(words) >= 2 and words[0] in flags:
                pending.append((path.parent / words[1]).resolve())
    return top, seen


def ensure_requirements(arguments: list[str], prefix: Path | None = None) -> bool:
    """``pip install *arguments*`` unless these exact files are already installed.

    The receipt lives in the venv, so a rebuilt venv installs again. Returns
    whether pip ran.
    """
    top, files = requirement_files(arguments)
    digest = hashlib.sha256(
        "\0".join([sys.executable, sys.version, platform.machine()]).encode()
    )
    for path in files:
        digest.update(f"\0{path}\0".encode() + path.read_bytes())
    key = " ".join(str(path) for path in sorted(top))
    receipt = (prefix or Path(sys.prefix)) / PIP_RECEIPT
    try:
        receipts = json.loads(receipt.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        receipts = {}
    if receipts.get(key) == digest.hexdigest():
        return False
    subprocess.run([sys.executable, "-m", "pip", "install", *arguments], check=True)
    receipts[key] = digest.hexdigest()
    receipt.write_text(json.dumps(receipts, indent=1, sort_keys=True), encoding="utf-8")
    return True


def prepare(root: Path = ROOT) -> None:
    ensure_requirements(["-r", str(root / "webapp/daemon/requirements.txt")])
    ensure_native(root)


NOTES_INPUTS = ("notes_web/src", "notes_web/index.html", "notes_web/vite.config.js",
                "notes_web/package.json", "notes_web/package-lock.json")
LEGAL_INPUTS = ("scripts/stage_tauri_legal_artifacts.py", "webapp/daemon/requirements.txt",
                "webapp/daemon/requirements-build.txt", "pyproject.toml",
                "notes_web/package-lock.json", "webapp/frontend/package-lock.json",
                "webapp/frontend/src-tauri/Cargo.lock", "LICENSE", "COPYING-GPL-3.0.txt",
                "COPYING-GPL-2.0.txt", "COPYRIGHT.txt", "THIRD_PARTY_NOTICES.txt")
CORPUS_INPUTS = ("corpus", "scripts/stage_corpus_resources.py", "scripts/stage_corpus_pack_seed.py",
                 "scripts/staging_tree.py", "Makefile")
RUNTIME_INPUTS = ("Res", "Data/rt_0p5.txt", "parsers/query_corpus.py",
                  "scripts/stage_tauri_runtime_resources.py", "scripts/staging_tree.py")
TARGET = "webapp/frontend/src-tauri/target"


def inputs_digest(root: Path, inputs, extra: str = "") -> str:
    digest = hashlib.sha256(extra.encode())
    for name in inputs:
        path = root / name
        files = sorted(f for f in path.rglob("*") if f.is_file()) if path.is_dir() else [path]
        for file in files:
            stat = file.stat() if file.is_file() else None
            digest.update(f"{file.relative_to(root)}\0{stat and stat.st_mtime_ns}\0{stat and stat.st_size}\0".encode())
    return digest.hexdigest()


def stage_resources(root: Path = ROOT) -> None:
    """Tauri dev resources: restage only for changed inputs; never block the smoke.

    A receipt holds the input digest and the digest of what the step left
    behind, so a packaging build that restaged the same tree (with release
    pack seeds or its own venv's licences) is staged again for development.
    """
    receipt_path = root / "webapp/frontend/.tmp/dev-resources.json"
    try:
        receipts = json.loads(receipt_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        receipts = {}
    steps = (
        ("corpus", CORPUS_INPUTS, (f"{TARGET}/aries-corpus-resources", f"{TARGET}/aries-pack-seeds"),
         ["make", "--no-print-directory", "web-corpus"]),
        ("notes", NOTES_INPUTS, ("Res/notes/index.html",), ["make", "--no-print-directory", "web-notes"]),
        ("legal", LEGAL_INPUTS, (f"{TARGET}/aries-legal/DEPENDENCY_LICENSES.txt",),
         ["make", "--no-print-directory", "web-legal"]),
        ("runtime", RUNTIME_INPUTS, (f"{TARGET}/aries-runtime-resources",),
         ["python3", "scripts/stage_tauri_runtime_resources.py"]),
    )
    extra = os.environ.get("ARIES_PACK_SEED_SOURCES", "")
    for name, inputs, outputs, command in steps:
        digest = inputs_digest(root, inputs, extra)
        if (all((root / output).exists() for output in outputs)
                and receipts.get(name) == f"{digest}:{inputs_digest(root, outputs)}"):
            continue
        if subprocess.run(command, cwd=root).returncode == 0:
            receipts[name] = f"{digest}:{inputs_digest(root, outputs)}"
        else:
            receipts.pop(name, None)
            print(f"warning: {name} staging failed; starting the smoke app anyway", file=sys.stderr)
    receipt_path.parent.mkdir(parents=True, exist_ok=True)
    receipt_path.write_text(json.dumps(receipts), encoding="utf-8")


if __name__ == "__main__":
    arguments = sys.argv[1:]
    if arguments == ["--resources"]:
        stage_resources()
    elif arguments == ["--native"]:
        ensure_native()
    elif arguments[:1] == ["--requirements"]:
        ensure_requirements(arguments[1:])
    else:
        prepare()
