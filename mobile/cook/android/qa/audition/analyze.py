"""Report the real AAudio stream duration and, when available, loopback signal."""

import argparse
import array
import datetime
from pathlib import Path
import re
import subprocess
import sys


def native_events(trace):
    started = {}
    for entry in trace.read_text().splitlines():
        event = re.search(r"^\s*(\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+).*AAudioStream_request(Start|Stop)\(s#(\d+)\) called", entry)
        if not event:
            continue
        stamp, action, stream = event.groups()
        time = datetime.datetime.strptime("2000-" + stamp, "%Y-%m-%d %H:%M:%S.%f")
        if action == "Start":
            started[stream] = time
        elif stream in started:
            yield stream, (time - started.pop(stream)).total_seconds()


def measure_native(files):
    events = list(native_events(files / "aaudio.txt"))
    assert events, "No paired AAudio start and stop events"
    for stream, seconds in events:
        print(f"AAudio stream {stream} active for {seconds:.3f} s")
    assert any(2.7 <= seconds <= 3.5 for _, seconds in events), "No approximately three-second AAudio stream"
    probe = (files / "probe.txt").read_text()
    elapsed = re.search(r"natural\w* at device uptime .*?elapsed (\d+) ms", probe)
    if elapsed:
        print(f"Sampler returned to Preview after {elapsed[1]} ms")


def measure_recording(files):
    video = files / "night-bus-preview.webm"
    if not video.is_file():
        print("No emulator WebM recording returned")
        return
    codec = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
        "stream=codec_name", "-of", "csv=p=0", str(video)
    ], text=True).strip()
    if not codec:
        print("Emulator WebM has no audio track")
        return
    decoded = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(video), "-map", "0:a:0",
        "-ar", "48000", "-ac", "2", "-f", "s16le", "-"
    ])
    samples = array.array("h", decoded)
    if sys.byteorder != "little":
        samples.byteswap()
    peak = max(map(abs, samples), default=0)
    if peak < 16:
        print(f"Emulator WebM uses {codec}; loopback did not contain audible signal (peak {peak} LSB)")
        return
    active = [index for index, sample in enumerate(samples) if abs(sample) >= 16]
    print(f"Emulator WebM uses {codec}; nonzero speaker loopback spans "
          f"{active[0] / 96000:.3f}–{active[-1] / 96000:.3f} s, peak {peak} LSB")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("evidence", type=Path)
    args = cli.parse_args()
    measure_native(args.evidence)
    measure_recording(args.evidence)
