"""Capture timestamped Android frames after selecting a generated SAF fixture."""

import argparse
from pathlib import Path
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("adb")
    parser.add_argument("serial")
    parser.add_argument("x", type=int)
    parser.add_argument("y", type=int)
    parser.add_argument("output", type=Path)
    parser.add_argument("--seconds", type=float, default=16)
    parser.add_argument("--interval", type=float, default=0.6)
    args = parser.parse_args()
    args.output.mkdir(exist_ok=False, parents=True)
    adb = [args.adb, "-s", args.serial]

    started = time.monotonic()
    subprocess.run(adb + ["shell", "input", "tap", str(args.x), str(args.y)], check=True, timeout=15)
    delivered = time.monotonic()
    with (args.output / "times.tsv").open("w") as log:
        log.write(f"tap_command_return_s\t{delivered - started:.3f}\n")
        log.write("frame\tcapture_started_after_tap_s\tcapture_finished_after_tap_s\n")
        index = 0
        while time.monotonic() - delivered < args.seconds:
            before = time.monotonic()
            try:
                png = subprocess.check_output(adb + ["exec-out", "screencap", "-p"], timeout=10)
            except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
                print(f"Capture failed at {before - delivered:.3f}s", flush=True)
            else:
                filename = f"frame-{index:03}.png"
                (args.output / filename).write_bytes(png)
                row = f"{filename}\t{before - delivered:.3f}\t{time.monotonic() - delivered:.3f}"
                log.write(row + "\n")
                log.flush()
                print(row, flush=True)
                index += 1
            time.sleep(args.interval)


if __name__ == "__main__":
    main()
