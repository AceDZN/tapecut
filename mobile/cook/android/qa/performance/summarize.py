#!/usr/bin/env python3
"""Summarize Measure.java log records and HWUI frame deadlines."""
import argparse
from collections import defaultdict
import csv
import math
from pathlib import Path
import re
import statistics


def summary(values):
    values = sorted(values)
    return f"n={len(values)} median={statistics.median(values):.2f} ms p95={values[math.ceil(0.95 * len(values)) - 1]:.2f} ms"


def timed_frames(lines, beginning, end):
    frames = {}
    header = None
    for line in lines:
        if line.startswith("Flags,"):
            header = next(csv.reader([line]))
            continue
        if not header or not re.match(r"^\d+,", line):
            continue
        values = dict(zip(header, next(csv.reader([line]))))
        fields = ("Flags", "IntendedVsync", "FrameDeadline", "FrameCompleted")
        if not all(values.get(field, "").isdigit() for field in fields):
            continue
        flags, intended, deadline, completed = [int(values[field]) for field in fields]
        if (flags == 0 and beginning <= intended <= end + 50_000_000
                and intended < deadline < 2**63 - 1 and intended < completed < 2**63 - 1):
            frames[intended] = (completed - intended, completed > deadline)
    return frames.values()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("logs", nargs="+", type=Path)
    args = parser.parse_args()
    text = "\n".join(path.read_text() for path in args.logs)
    samples = [list(map(int, parts)) for parts in re.findall(r"(?m)^STARTUP \d+ (\d+) (\d+) (\d+) (\d+)$", text)]
    if samples:
        for label, column in zip(
            ("Cold launch to Projects nodes", "Cold launch to captured Projects frame",
             "Open Night bus to arrangement nodes", "Open Night bus to captured arrangement frame"),
            zip(*samples),
        ):
            print(f"{label}: {summary(column)}")
    metrics = defaultdict(list)
    for match in re.finditer(r"(?ms)^GESTURE (\w+-\d+) (\d+) (\d+) (\S*) (\S*)\n(.*?)^GESTURE END", text):
        name, start, end, before, after, profile = match.groups()
        frames = list(timed_frames(profile.splitlines(), int(start), int(end)))
        missed = sum(late for _, late in frames)
        changed = bool(before and after and before != after)
        print(f"{name}: ruler {before} → {after}, {len(frames)} frames, {missed} deadlines missed, viewport_changed={changed}")
        if changed:
            metrics[name.split("-")[0]].extend(frames)
    for label, frames in metrics.items():
        if not frames:
            continue
        latency = [duration / 1e6 for duration, _ in frames]
        missed = sum(late for _, late in frames)
        print(f"{label} changed-viewport frames: {summary(latency)}, missed={missed}/{len(frames)} ({missed / len(frames):.1%})")


if __name__ == "__main__":
    main()
