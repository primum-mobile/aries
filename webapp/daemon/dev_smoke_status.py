# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Development smoke check: does the running app run the current sources?

The daemon reloads itself in place when a backend source changes and Next
hot-reloads the frontend. This check proves both happened: the daemon's
`/health` load time is newer than every watched backend source, and the app
window reports no build or runtime error through Next's dev endpoint
(`/_next/mcp`, tool `get_errors`). It prints one line per part and exits 1
when either part is stale or broken.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import time
from typing import Any, Callable
import urllib.request

from webapp.daemon import dev_reload


DAEMON_LOG = Path.home() / "Library/Logs/sh.aries.desktop/aries-daemon.err.log"


def daemon_loaded_at(port: int, timeout: float = 2.0) -> float | None:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=timeout) as response:
            value = json.load(response).get("loadedAt")
        return float(value) if value is not None else None
    except (OSError, ValueError, TypeError, AttributeError):
        return None


def settled_daemon(
    root: Path,
    port: int,
    wait: float,
    loaded_at: Callable[[int], float | None] = daemon_loaded_at,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[float | None, list[tuple[Path, float]]]:
    """Give a reload in progress `wait` seconds, then return its load time and stale sources."""
    deadline = time.monotonic() + wait
    while True:
        loaded = loaded_at(port)
        stale = dev_reload.stale_sources(root, loaded) if loaded is not None else []
        if (loaded is not None and not stale) or time.monotonic() >= deadline:
            return loaded, stale
        sleep(1.0)


def last_traceback(log: Path = DAEMON_LOG, lines: int = 12) -> list[str]:
    try:
        text = log.read_text(encoding="utf-8", errors="replace").splitlines()[-400:]
    except OSError:
        return []
    starts = [index for index, line in enumerate(text) if line.startswith("Traceback")]
    return text[starts[-1]:][-lines:] if starts else []


def frontend_errors(port: int, timeout: float = 20.0) -> dict[str, Any]:
    """Ask the Next dev server for the app window's current error overlay state."""
    body = json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "get_errors", "arguments": {}},
    }).encode()
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/_next/mcp", data=body,
        headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8", errors="replace")
    except OSError as exc:
        return {"error": f"Next dev server did not answer ({exc})"}
    return parse_error_state(raw)


def parse_error_state(raw: str) -> dict[str, Any]:
    for line in raw.splitlines():
        if not line.startswith("data:"):
            continue
        try:
            message = json.loads(line[5:].strip())
            return json.loads(message["result"]["content"][0]["text"])
        except (ValueError, KeyError, IndexError, TypeError):
            break
    return {"error": "Next dev server sent no error state"}


def describe_frontend(state: dict[str, Any]) -> list[str]:
    """Readable lines for every build, runtime and config error, or [] when clean."""
    if state.get("error"):
        return [str(state["error"])]
    lines = [f"config: {error.get('message', '')}" for error in state.get("configErrors") or []]
    for session in state.get("sessionErrors") or []:
        url = session.get("url") or "/"
        if session.get("buildError"):
            build = [line.strip() for line in str(session["buildError"]).splitlines() if line.strip()]
            lines.append(f"build error on {url}: {': '.join(build[:2])}")
        for error in session.get("runtimeErrors") or []:
            frame = next((f for f in error.get("stack") or [] if "node_modules" not in str(f.get("file"))), None)
            where = f" at {frame['file']}:{frame.get('line')}" if frame else ""
            lines.append(f"{error.get('errorName', 'Error')} on {url}: {error.get('message', '')}{where}")
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--daemon-port", type=int, default=8765)
    parser.add_argument("--frontend-port", type=int, default=3000)
    parser.add_argument("--wait", type=float, default=30.0, help="seconds to let a reload in progress finish")
    args = parser.parse_args(argv)
    root = dev_reload.ROOT
    ok = True

    loaded, stale = settled_daemon(root, args.daemon_port, args.wait)
    if loaded is None:
        ok = False
        print("daemon: not answering, or it does not report its load time")
        for line in last_traceback():
            print(f"  {line}")
    elif stale:
        ok = False
        newest, mtime = stale[0]
        print(f"daemon: stale, loaded {time.strftime('%H:%M:%S', time.localtime(loaded))}; "
              f"{newest.relative_to(root)} changed {time.strftime('%H:%M:%S', time.localtime(mtime))}"
              f"{f' and {len(stale) - 1} more' if len(stale) > 1 else ''}")
        for line in last_traceback():
            print(f"  {line}")
    else:
        print(f"daemon: current, loaded {time.strftime('%H:%M:%S', time.localtime(loaded))}")

    problems = describe_frontend(frontend_errors(args.frontend_port))
    if problems:
        ok = False
        print("frontend: " + problems[0])
        for line in problems[1:8]:
            print(f"  {line}")
    else:
        print("frontend: current, no build or runtime errors in the app window")

    print("smoke current" if ok else "smoke not current")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
