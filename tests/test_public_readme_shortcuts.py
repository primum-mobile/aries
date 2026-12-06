# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Every shortcut list is written from shortcut_registry.py and kept current."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_shortcut_docs_match_the_registry() -> None:
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts/gen_shortcut_docs.py"), "--check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_public_make_check_uses_its_prepared_virtual_environment() -> None:
    makefile = (ROOT / "Makefile").read_text(encoding="utf-8")

    assert "check: build-ext web-corpus web-tauri-test-resources web-legal web-check-deps" in makefile
    assert "web-check-deps: web-build-deps" in makefile
    assert "PIP_INSTALL = $(WEB_PYTHON) -m webapp.daemon.dev_runtime --requirements" in makefile
    assert "$(PIP_INSTALL) -r requirements-dev.txt" in makefile
    assert "PYTHONPATH=$(SWEP_SRC) $(WEB_PYTHON) -m pytest" in makefile
