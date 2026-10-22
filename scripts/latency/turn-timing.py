#!/usr/bin/env python3
"""Summarize OpenClaw agent turn latency from the gateway log.

Usage:
  python3 scripts/turn-timing.py                 # today's log, last 10 runs
  python3 scripts/turn-timing.py --runs 20 --log /tmp/openclaw/openclaw-2026-10-14.log
"""

from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import statistics
from collections import OrderedDict

LOG_DIR = os.environ.get("OPENCLAW_LOG_DIR", "/tmp/openclaw")
MILESTONES = ("turn_accepted", "tool_execution_started", "assistant_output_started")
STAGES = ("plugin-config-recovery", "tools", "context", "runtime-start")


def default_log() -> str | None:
    today = os.path.join(LOG_DIR, f"openclaw-{dt.date.today():%Y-%m-%d}.log")
    if os.path.exists(today):
        return today
    logs = sorted(glob.glob(os.path.join(LOG_DIR, "openclaw-*.log")))
    return logs[-1] if logs else None


def parse_runs(path: str) -> "OrderedDict[str, dict]":
    runs: OrderedDict[str, dict] = OrderedDict()
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            payload = record.get("1")
            if not isinstance(payload, dict) or "runId" not in payload:
                continue
            run = runs.setdefault(payload["runId"], {"time": record.get("time", "")})
            milestone = payload.get("milestone")
            if milestone in MILESTONES:
                run.setdefault(milestone, payload.get("totalMs"))
            if milestone == "tool_execution_started":
                # One idx-assistant exec per message is the target; more means the
                # model re-ran the skill or wandered into other tools.
                run["tool_calls"] = run.get("tool_calls", 0) + 1
            for span in payload.get("stages") or payload.get("spans") or []:
                name = span.get("name")
                if name in STAGES:
                    run.setdefault(name, span.get("durationMs"))
    return runs


def fmt(ms: object) -> str:
    return f"{ms / 1000:6.1f}s" if isinstance(ms, (int, float)) else "     -"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--log", default=default_log())
    parser.add_argument("--runs", type=int, default=10)
    args = parser.parse_args()

    if not args.log or not os.path.exists(args.log):
        print(f"No OpenClaw log found (looked in {LOG_DIR}).")
        return 1

    runs = [(rid, r) for rid, r in parse_runs(args.log).items() if "assistant_output_started" in r]
    runs = runs[-args.runs :]
    if not runs:
        print(f"No completed agent turns in {args.log}.")
        return 1

    header = ["time", "run", "plugins", "tools", "rt-start", "accepted", "tool", "1st-out", "calls"]
    print(f"{header[0]:<9} {header[1]:<8} " + " ".join(f"{h:>7}" for h in header[2:]))
    for rid, r in runs:
        clock = r["time"][11:19]
        cells = [r.get("plugin-config-recovery"), r.get("tools"), r.get("runtime-start")]
        cells += [r.get(m) for m in MILESTONES]
        print(f"{clock:<9} {rid[:8]:<8} " + " ".join(f"{fmt(c):>7}" for c in cells) + f" {r.get('tool_calls', 0):>7}")

    first_out = [r["assistant_output_started"] for _, r in runs]
    print(
        f"\n{len(runs)} turns  first output: median {fmt(statistics.median(first_out)).strip()}"
        f"  max {fmt(max(first_out)).strip()}  (target < 8.0s)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
