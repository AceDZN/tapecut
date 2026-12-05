"""Stage real audio for iPhone Simulator and audit its saved export independently."""
import argparse
import array
import hashlib
import importlib.util
import io
import json
import math
import sqlite3
import subprocess
import sys
import tempfile
import wave
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[4]
NIGHT_BUS = REPO / "mobile/cook/android/qa/audition/outputs/Night bus.tapecut"
RATE = 48_000
DECLICK_FRAMES = 192
PLACEMENT_FRAMES = (144_000, 288_000, 288_000)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def fixture_generator():
    spec = importlib.util.spec_from_file_location(
        "tapecut_audio_fixtures", REPO / "packages/audio-fixtures/generate.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    spec.loader.exec_module(module)
    return module


def sha256(payload):
    return hashlib.sha256(payload).hexdigest()


def read_bundle(path):
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        require(
            (manifest.get("format"), manifest.get("formatVersion")) == ("tapecut-project", 1),
            f"{path} is not the expected v1 portable project",
        )
        media = {}
        for asset in manifest["assets"]:
            payload = archive.read(asset["path"])
            require(
                (len(payload), sha256(payload)) == (asset["bytes"], asset["sha256"]),
                f"Asset verification failed for {asset['path']}",
            )
            media[asset["path"]] = payload
    return manifest, media


def generate(folder, night_bus_name, placement_name):
    generator = fixture_generator()
    folder.mkdir(parents=True, exist_ok=True)
    for name in (night_bus_name, placement_name):
        require(
            name.strip() == name and name not in ("", ".", "..") and Path(name).name == name,
            f"Invalid fixture project name {name!r}",
        )
    require(
        night_bus_name.casefold() != placement_name.casefold(),
        "Choose different portable project names",
    )
    # Dedicated scratch output. An existing unrelated file is never replaced.
    for name in ("Station.wav", f"{night_bus_name}.tapecut", f"{placement_name}.tapecut"):
        require(not (folder / name).exists(), f"Fixture already exists at {folder / name}")
    manifest, media = read_bundle(NIGHT_BUS)
    if night_bus_name == "Night bus":
        (folder / "Night bus.tapecut").write_bytes(NIGHT_BUS.read_bytes())
    else:
        manifest["project"]["name"] = night_bus_name
        generator.write_bundle(folder / f"{night_bus_name}.tapecut", manifest, media)

    # The first cut fallback shares the exact source payload exercised by the Files import.
    with tempfile.TemporaryDirectory(prefix="tapecut-ios-fixture-") as scratch:
        generator.build(Path(scratch), False)
        manifest, media = read_bundle(Path(scratch) / "First cut.tapecut")
        manifest["project"]["name"] = placement_name
        (folder / "Station.wav").write_bytes((Path(scratch) / "Station.wav").read_bytes())
        generator.write_bundle(folder / f"{placement_name}.tapecut", manifest, media)
    for name in ("Station.wav", f"{night_bus_name}.tapecut", f"{placement_name}.tapecut"):
        path = folder / name
        print(f"{path.resolve()}  {path.stat().st_size} bytes  {sha256(path.read_bytes())}")


def pcm16(payload):
    samples = array.array("h", payload)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples


def read_wave(input_file):
    with wave.open(input_file, "rb") as wav:
        require(wav.getsampwidth() == 2 and wav.getframerate() == RATE, "Expected 48 kHz PCM16")
        channels = wav.getnchannels()
        frames = wav.getnframes()
        samples = pcm16(wav.readframes(frames))
    require(len(samples) == frames * channels, "Truncated WAV data")
    return frames, channels, samples


def declick(frame, length):
    return min(1, frame / DECLICK_FRAMES, (length - frame) / DECLICK_FRAMES)


def source_reference(station, scenario):
    frames, channels, original = read_wave(str(station))
    require((frames, channels) == (576_000, 2), "Expected generated 12 s stereo Station.wav")
    source_in, source_out, start = PLACEMENT_FRAMES
    reference = array.array("d")
    if scenario == "placement":
        reference = array.array("d", [0]) * (start * 2)
    length = source_out - source_in
    for relative_frame in range(length):
        source = (source_in + relative_frame) * 2
        fade = declick(relative_frame, length)
        reference.extend((original[source] * fade, original[source + 1] * fade))
    return reference


def bus_reference(bundle, muted_track):
    manifest, payloads = read_bundle(bundle)
    project = manifest["project"]
    require(project["sampleRate"] == RATE, "Expected a 48 kHz project")
    tracks = {track["id"]: track for track in project["tracks"]}
    sources = {source["id"]: source for source in project["sources"]}
    paths = {asset["id"]: asset["path"] for asset in manifest["assets"]}
    if muted_track:
        require(muted_track in {track["name"] for track in tracks.values()}, f"Unknown track {muted_track}")
    frames = max(clip["startFrames"] + clip["durationFrames"] for clip in project["clips"])
    expected = array.array("d", [0]) * (frames * 2)
    for clip in project["clips"]:
        track = tracks[clip["trackId"]]
        if track["muted"] or track["name"] == muted_track:
            continue
        if any(item["solo"] for item in tracks.values()) and not track["solo"]:
            continue
        source = sources[clip["sourceId"]]
        clip_frames, channels, audio = read_wave(io.BytesIO(payloads[paths[source["assetId"]]]))
        offset, start, length = (clip[key] for key in ("offsetFrames", "startFrames", "durationFrames"))
        require(channels in (1, 2) and offset + length <= clip_frames, "Unexpected source metadata")
        require(clip["fadeInFrames"] == clip["fadeOutFrames"] == 0, "Expected the unfaded Night bus fixture")
        gain = track["gain"] * clip["gain"] * project["masterGain"]
        for delta in range(length):
            effective_gain = gain * declick(delta, length)
            left = (offset + delta) * channels
            dest = (start + delta) * 2
            expected[dest] += audio[left] * effective_gain
            expected[dest + 1] += audio[left + channels - 1] * effective_gain
    return expected


def read_export(path, kbps):
    if path.suffix.lower() == ".wav":
        frames, channels, decoded = read_wave(str(path))
        require(path.stat().st_size == 44 + frames * 4, "Unexpected WAV header or payload size")
        return frames, channels, decoded
    require(path.suffix.lower() == ".mp3", "Expected a saved WAV or MP3 file")
    stream = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=codec_name,sample_rate,channels,bit_rate", "-of", "json", str(path),
    ]))["streams"][0]
    require(stream["codec_name"] == "mp3" and int(stream["sample_rate"]) == RATE, "Expected 48 kHz MP3")
    require(int(stream["bit_rate"]) == kbps * 1000, f"Expected {kbps} kbps MP3")
    channels = stream["channels"]
    decoded = pcm16(subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path), "-map", "0:a:0", "-f", "s16le", "-",
    ]))
    return len(decoded) // channels, channels, decoded


def verify_export(args):
    path = args.file
    reference = (
        bus_reference(args.bundle, args.mute_track)
        if args.scenario == "night-bus"
        else source_reference(args.station, args.scenario)
    )
    frames, channels, samples = read_export(path, args.kbps)
    require((frames, channels, len(samples)) == (len(reference) // 2, 2, len(reference)),
            f"Expected {len(reference) // 2} stereo frames, got {frames} frames and {channels} channels")
    is_mp3 = path.suffix.lower() == ".mp3"
    peak = max(map(abs, reference)) / 32768
    ceiling = 10 ** ((-1.5 if is_mp3 else -1) / 20)
    gain = ceiling / peak if peak > 0 and (args.normalize or peak > ceiling) else 1
    scale = gain * 32767 / 32768
    peak_error = 0
    energy = difference = dot = actual_energy = 0
    for actual, sample in zip(samples, reference):
        expected = sample * scale
        error = abs(actual - expected)
        peak_error = max(peak_error, error)
        difference += error * error
        energy += expected * expected
        actual_energy += actual * actual
        dot += actual * expected
    require(energy > 0 and actual_energy > 0, "Expected nonzero audio")
    normalized_error = math.sqrt(difference / energy)
    correlation = dot / math.sqrt(energy * actual_energy)
    if is_mp3:
        require(normalized_error < 0.17 and correlation > 0.98,
                f"Decoded MP3 does not match the source render (relative RMS {normalized_error:.4f}, correlation {correlation:.5f})")
    else:
        require(peak_error <= 1.55, f"WAV PCM differs from the source render by up to {peak_error:.3f} LSB")
    if args.scenario == "placement":
        boundary = PLACEMENT_FRAMES[2] * 2
        # MP3 banks may smear the exact boundary, so leave the last 50 ms of the lead-in out.
        quiet = samples[:boundary - (RATE // 10 if is_mp3 else 0)]
        quiet_peak = max(map(abs, quiet))
        require(quiet_peak <= (16 if is_mp3 else 1), f"Unexpected sound before placement: {quiet_peak} LSB")
        print(f"Placement start frame {boundary // 2}; leading-silence peak {quiet_peak} LSB")
    print(f"{path.resolve()}: {frames} frames ({frames / RATE:.3f} s), {channels} channels at {RATE} Hz")
    print(f"Peak {max(map(abs, samples))} LSB, predicted gain {20 * math.log10(gain):.3f} dB, "
          f"peak error {peak_error:.3f} LSB, relative RMS error {normalized_error:.6f}, correlation {correlation:.8f}")
    print(f"{path.stat().st_size} bytes, SHA-256 {sha256(path.read_bytes())}")


def verify_project(args):
    with sqlite3.connect(f"{args.database.resolve().as_uri()}?mode=ro", uri=True) as database:
        database.execute("BEGIN")
        rows = database.execute("SELECT id, body FROM projects ORDER BY position").fetchall()
        projects = [(project_id, json.loads(body)) for project_id, body in rows]
        matches = [(project_id, project) for project_id, project in projects if project["name"] == args.project]
        require(len(matches) == 1, f"Expected one project named {args.project!r}; found {len(matches)}")
        project_id, project = matches[0]
        members = {"sources": {}, "tracks": {}, "clips": {}}
        for kind, body in database.execute("SELECT kind, body FROM members WHERE project=?", (project_id,)):
            item = json.loads(body)
            members[kind][item["id"]] = item
    evidence = []
    for clip in members["clips"].values():
        source = members["sources"][clip["sourceId"]]["name"]
        track = members["tracks"][clip["trackId"]]["name"]
        frames = (clip["inFrame"], clip["outFrame"], clip["start"])
        if source == "Station.wav" and track == "Voice" and frames == PLACEMENT_FRAMES:
            evidence.append({"clip": clip["name"], "source": source, "track": track,
                             "inFrame": frames[0], "outFrame": frames[1], "startFrame": frames[2]})
    expected_count = 1 if args.placement == "present" else 0
    require(len(members["clips"]) == expected_count,
            f"Expected {expected_count} total clip(s); found {len(members['clips'])}")
    require(len(evidence) == expected_count,
            f"Expected {expected_count} exact 3–6 s Station placement(s) at 6 s; found {len(evidence)}")
    print(json.dumps({"project": args.project, "revision": project["revision"], "clips": len(members["clips"]),
                      "placement": args.placement, "matchingClips": evidence}, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("generate", help="write fixtures to a fresh scratch directory")
    create.add_argument("folder", type=Path)
    create.add_argument("--night-bus-name", default="Night bus")
    create.add_argument("--placement-name", default="First cut")
    audio = commands.add_parser("verify-export", help="verify the actual saved export against the fixture audio")
    audio.add_argument("file", type=Path)
    audio.add_argument("--scenario", required=True, choices=("placement", "sampler", "night-bus"))
    audio.add_argument("--station", type=Path, help="Station.wav generated for the run")
    audio.add_argument("--bundle", type=Path, default=NIGHT_BUS)
    audio.add_argument("--mute-track", help="one Night bus track to silence in the reference mix")
    audio.add_argument("--normalize", action=argparse.BooleanOptionalAction, default=True)
    audio.add_argument("--kbps", type=int, default=192)
    project = commands.add_parser("verify-project", help="verify the exact placement in native SQLite read-only")
    project.add_argument("database", type=Path)
    project.add_argument("--project", default="First cut")
    project.add_argument("--placement", choices=("present", "absent"), default="present")
    options = parser.parse_args()
    try:
        if options.command == "generate":
            generate(options.folder, options.night_bus_name, options.placement_name)
        elif options.command == "verify-export":
            if options.mute_track and options.scenario != "night-bus":
                parser.error("--mute-track requires --scenario night-bus")
            if options.scenario != "night-bus" and options.station is None:
                parser.error("--station is required for placement and sampler checks")
            verify_export(options)
        else:
            verify_project(options)
    except (IndexError, KeyError, OSError, ValueError, sqlite3.Error, wave.Error,
            zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
