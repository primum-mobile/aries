#!/usr/bin/env python3
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Build the native transit kernel from its checked-in generated C source."""

from __future__ import annotations

import sys
from pathlib import Path

from setuptools import Extension, setup


REPO_ROOT = Path(__file__).resolve().parents[1]
SWEP_ROOT = REPO_ROOT / "SWEP" / "src"
KERNEL_ROOT = REPO_ROOT / "aries" / "astrology" / "transit_fast"
SWEP_SOURCES = (
	"swecl.c",
	"swedate.c",
	"swehel.c",
	"swehouse.c",
	"swejpl.c",
	"swemmoon.c",
	"swemplan.c",
	"swepcalc.c",
	"swepdate.c",
	"sweph.c",
	"swephlib.c",
)


def native_compile_args() -> list[str]:
	# MSVC already supplies its release optimization flags. The explicit flags
	# below are GCC/Clang-only and make the extension build fail under cl.exe.
	if sys.platform == "win32":
		return []
	return ["-O3", "-fvisibility=hidden"]


def native_define_macros() -> list[tuple[str, str | None]]:
	# Same process-wide Swiss Ephemeris state as sweastrology (SWEP/src/setup.py):
	# macOS has no TLS in sweodef.h; MSVC and GCC would otherwise make it
	# per-thread, and the kernel's process-wide "path already set" cache would
	# then skip setting the path on a new daemon thread.
	return [("TLSOFF", None)]


setup(
	name="aries-transit-kernel",
	packages=[],
	ext_modules=[
		Extension(
			"aries.astrology.transit_fast._transit_kernel",
			sources=[
				str(KERNEL_ROOT / "_transit_kernel.c"),
				*(str(SWEP_ROOT / name) for name in SWEP_SOURCES),
			],
			include_dirs=[str(SWEP_ROOT)],
			define_macros=native_define_macros(),
			extra_compile_args=native_compile_args(),
		)
	],
)
