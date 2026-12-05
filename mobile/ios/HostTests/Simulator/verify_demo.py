"""Verify a saved full-project iPhone demo WAV against the checked-in music."""
import argparse
import array
import itertools
import json
import math
import sqlite3
import subprocess
import sys
import wave
from pathlib import Path

from fixtures import DECLICK_FRAMES, RATE, REPO, read_wave, require, sha256

NAME = "Trust the Process"
FRAMES = 64 * RATE
STEMS = REPO / "public/demo/trust-the-process"

# Independent expectations from the product's 64-second score.
SCORE = (
    ("0 Lead Vocals.mp3", "Lead vocals", 1, (
        ("Verse", 8, 24, .08, .3),
        ("Hook", 32, 48, .08, .4),
        ("Last phrase", 52, 60, .08, 1.2),
    )),
    ("1 Drums.mp3", "Drums", .85, (
        ("Groove", 4, 24, .04, 0),
        ("Build", 24, 32, 0, .25),
        ("Drums return", 40, 60, .04, 1.2),
    )),
    ("2 Bass.mp3", "Bass", .8, (
        ("Bassline", 4, 32, .12, .4),
        ("Bass return", 40, 60, .12, 1.2),
    )),
    ("3 Guitar.mp3", "Guitar", .9, (
        ("Guitar intro", 0, 16, 1.2, 0),
        ("Rhythm", 16, 32, 0, .3),
        ("Breakdown", 32, 40, .3, .4),
        ("Guitar return", 40, 56, .15, 1.5),
    )),
    ("4 Keyboard.mp3", "Keys", .85, (
        ("Keys bed", 0, 24, 1.8, 1.2),
        ("Breakdown keys", 28, 40, 1.2, 0),
        ("Outro", 40, 64, 0, 4),
    )),
)


def load_project(database):
    with sqlite3.connect(f"{database.resolve().as_uri()}?mode=ro", uri=True) as connection:
        connection.execute("BEGIN")
        candidates = [json.loads(body) for (body,) in connection.execute("SELECT body FROM projects")]
        demos = [item for item in candidates if item["name"] == NAME and not item.get("trashedAt")]
        require(len(demos) == 1, f"Expected one saved {NAME} project, found {len(demos)}")
        project = demos[0]
        for kind in ("sources", "tracks", "clips"):
            project[kind] = []
        for kind, body in connection.execute(
            "SELECT kind, body FROM members WHERE project=? ORDER BY position", (project["id"],),
        ):
            project[kind].append(json.loads(body))
    return project


def audit_score(project, support):
    require(project["masterGain"] == 1, "Unexpected persisted demo master gain")
    require(len(project["sources"]) == len(project["tracks"]) == 5, "Expected five sources and tracks")
    require(len(project["clips"]) == 15, "Expected 15 clips")
    assets = []
    for source, track, (filename, name, gain, parts) in zip(project["sources"], project["tracks"], SCORE):
        require(source["name"] == filename, f"Expected ordinary source {filename}, got {source['name']}")
        require(source["frames"] == FRAMES and source["channels"] == 2, f"Wrong media duration or layout for {filename}")
        require((track["name"], track["gain"], track["mute"], track["solo"]) == (name, gain, False, False),
                f"Unexpected persisted track mix for {name}")
        associated = [clip for clip in project["clips"] if clip["trackId"] == track["id"]]
        actual = {
            (clip["name"], clip["start"], clip["inFrame"], clip["outFrame"],
             clip["fadeIn"], clip["fadeOut"], clip["gain"], clip["sourceId"])
            for clip in associated
        }
        wanted = {
            (label, first * RATE, first * RATE, last * RATE, round(fade_in * RATE),
             round(fade_out * RATE), 1, source["id"])
            for label, first, last, fade_in, fade_out in parts
        }
        require(len(associated) == len(parts) and actual == wanted, f"Incorrect persisted clips on {name}: {actual - wanted}")
        original = (STEMS / filename).read_bytes()
        digest = sha256(original)
        asset_id = source.get("assetId") or source["id"]
        require(Path(asset_id).name == asset_id and asset_id not in (".", ".."), "Invalid asset ID")
        record = json.loads((support / "Assets" / f"{asset_id}.json").read_text())
        require(record["name"] == filename, f"Incorrect asset record name for {filename}")
        for item in (source, record):
            require((item["bytes"], item["sha256"]) == (len(original), digest), f"Incorrect asset metadata for {filename}")
        relative = Path(record["original"])
        require(relative.parts == (digest, "original.mp3"), f"Incorrect original path for {filename}: {relative}")
        persisted = (support / "Originals" / relative).read_bytes()
        require(persisted == original, f"Persisted audio differs from the checked-in MP3 for {filename}")
        assets.append({"filename": filename, "track": name, "bytes": len(original), "sha256": digest})
    duration = max(clip["start"] + clip["outFrame"] - clip["inFrame"] for clip in project["clips"])
    require(duration == FRAMES, f"Unexpected demo arrangement length: {duration} frames")
    return assets


def decode(filename):
    path = STEMS / filename
    samples = array.array("f", subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path), "-map", "0:a:0", "-ac", "2",
        "-ar", str(RATE), "-f", "f32le", "-",
    ]))
    if sys.byteorder != "little":
        samples.byteswap()
    require(len(samples) == FRAMES * 2, f"Unexpected FFmpeg frame count for {filename}")
    return samples


def envelope(distance, fade, joined):
    if distance < fade:
        gain = math.sin(math.pi / 2 * distance / fade)
    else:
        gain = 1
    if not joined and fade < DECLICK_FRAMES and distance < DECLICK_FRAMES:
        gain *= distance / DECLICK_FRAMES
    return gain


def mix_reference(project):
    mixed = array.array("f", [0]) * (FRAMES * 2)
    for source, track in zip(project["sources"], project["tracks"]):
        decoded = decode(source["name"])
        clips = sorted((clip for clip in project["clips"] if clip["trackId"] == track["id"]),
                       key=lambda clip: clip["start"])
        gain = track["gain"] * project["masterGain"]
        for index, clip in enumerate(clips):
            start, end = clip["inFrame"], clip["outFrame"]
            joined_in = index > 0 and clips[index - 1]["outFrame"] == start
            joined_out = index + 1 < len(clips) and clips[index + 1]["inFrame"] == end
            clip_gain = gain * clip["gain"]
            fade_in, fade_out = clip["fadeIn"], clip["fadeOut"]
            flat_start = start + max(fade_in, 0 if joined_in else DECLICK_FRAMES)
            flat_end = end - max(fade_out, 0 if joined_out else DECLICK_FRAMES)
            for sample in range(flat_start * 2, flat_end * 2):
                mixed[sample] += decoded[sample] * clip_gain
            for frame in itertools.chain(range(start, flat_start), range(flat_end, end)):
                effective = clip_gain * envelope(frame - start, fade_in, joined_in)
                effective *= envelope(end - frame, fade_out, joined_out)
                sample = frame * 2
                mixed[sample] += decoded[sample] * effective
                mixed[sample + 1] += decoded[sample + 1] * effective
    return mixed


def audit_export(project, path, normalize):
    frames, channels, samples = read_wave(str(path))
    require((frames, channels) == (FRAMES, 2), "Expected a 64-second 48 kHz stereo PCM16 WAV")
    reference = mix_reference(project)
    ceiling = 10 ** (-1 / 20)
    reference_peak = max(map(abs, reference))
    gain = ceiling / reference_peak if normalize or reference_peak > ceiling else 1
    scale = gain * 32767
    energy = actual_energy = dot = squared_error = 0
    for actual, predicted in zip(samples, reference):
        expected = predicted * scale
        energy += expected ** 2
        actual_energy += actual ** 2
        dot += expected * actual
        squared_error += (actual - expected) ** 2
    rms = math.sqrt(actual_energy / len(samples)) / 32768
    require(rms >= .01 and energy > 0, f"Expected audible music, found RMS {rms:.6f}")
    correlation = dot / math.sqrt(energy * actual_energy)
    error = math.sqrt(squared_error / energy)
    require(correlation > .98 and error < .15,
            f"WAV differs from the FFmpeg-decoded score: correlation {correlation:.8f}, relative RMS error {error:.6f}")
    return {
        "file": str(path.resolve()), "bytes": path.stat().st_size, "sha256": sha256(path.read_bytes()),
        "frames": frames, "sampleRate": RATE, "channels": channels, "seconds": frames / RATE,
        "rmsDbfs": 20 * math.log10(rms), "peakDbfs": 20 * math.log10(max(map(abs, samples)) / 32768),
        "normalize": normalize, "expectedAppliedGain": gain,
        "ffmpegReferenceCorrelation": correlation, "ffmpegReferenceRelativeRmsError": error,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data_container", type=Path)
    parser.add_argument("evidence", type=Path, help="existing evidence directory")
    parser.add_argument("--wav", type=Path, help="saved WAV, defaults to Trust the Process.wav in evidence")
    parser.add_argument("--normalize", action="store_true", help="the verified export used Normalize")
    args = parser.parse_args()
    support = args.data_container / "Library" / "Application Support" / "TapeCut"
    wav = args.wav or args.evidence / f"{NAME}.wav"
    try:
        receipt = args.evidence / "trust-the-process-verification.json"
        require(not receipt.exists(), f"Evidence already exists at {receipt}")
        database = support / "projects.sqlite"
        project = load_project(database)
        assets = audit_score(project, support)
        result = {
            "project": NAME, "projectId": project["id"], "revision": project["revision"],
            "database": str(database.resolve()), "sources": len(assets),
            "tracks": len(project["tracks"]), "clips": len(project["clips"]), "assets": assets,
            "score": [{key: clip[key] for key in ("name", "trackId", "sourceId", "start", "inFrame", "outFrame", "fadeIn", "fadeOut", "gain")}
                      for clip in project["clips"]],
            "export": audit_export(project, wav, args.normalize),
        }
        payload = json.dumps(result, indent=2) + "\n"
        with receipt.open("x") as output:
            output.write(payload)
        print(payload, end="")
    except (KeyError, OSError, ValueError, sqlite3.Error, wave.Error, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
