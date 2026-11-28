# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Keep Python's full garbage collections out of interactive requests.

The daemon holds a large, long-lived heap (modules, ephemeris tables, charts,
PD tables, caches). CPython's automatic oldest-generation collection walks all
of it: a rete drag measured 40-50 ms pauses inside single steps
(``astrolabe.rete.daemon-gc``). Following CPython's own advice for
long-running servers (``gc.freeze``), everything alive after start-up and
after each idle collection is moved to the permanent generation, so the
automatic collections a request can trigger walk only what was created since.
The full collection, unfrozen, runs once the daemon has been idle for
``IDLE_S`` after any request, so garbage cycles are still freed.

No behaviour changes: objects are freed exactly as before, only when.
"""

from __future__ import annotations

import gc
import sys
import threading
import time

IDLE_S = 1.0
_POLL_S = 0.25

_state = {"busy": 0, "last": time.monotonic(), "dirty": False}
_guard = threading.Lock()
_started = False


def request_started() -> None:
    with _guard:
        _state["busy"] += 1
        _state["dirty"] = True


def request_finished() -> None:
    with _guard:
        _state["busy"] = max(0, _state["busy"] - 1)
        _state["last"] = time.monotonic()


def _collect_when_idle() -> None:
    while True:
        time.sleep(_POLL_S)
        with _guard:
            idle = _state["busy"] == 0 and time.monotonic() - _state["last"] >= IDLE_S
            if not (idle and _state["dirty"]):
                continue
            _state["dirty"] = False
        gc.unfreeze()
        gc.collect()
        gc.freeze()


def install() -> None:
    """Freeze the start-up heap and start the idle collector (once)."""
    global _started
    if _started or sys.platform == "emscripten":
        return
    _started = True
    gc.collect()
    gc.freeze()
    threading.Thread(target=_collect_when_idle, name="aries-gc-idle", daemon=True).start()
