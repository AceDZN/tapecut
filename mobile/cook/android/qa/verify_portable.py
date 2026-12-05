"""Prepare deterministic negative fixtures and verify Android public-provider outputs."""

import argparse
import array
import hashlib
import json
import math
from pathlib import Path
import struct
import sys
import wave
import zipfile


def archive(path):
    with zipfile.ZipFile(path) as bundle:
        assert bundle.testzip() is None, f"CRC failure in {path}"
        manifest = json.loads(bundle.read("manifest.json"))
        assert (manifest["format"], manifest["formatVersion"], manifest["rendererVersion"]) == (
            "tapecut-project", 1, 1
        )
        media = {asset["path"]: bundle.read(asset["path"]) for asset in manifest["assets"]}
        for asset in manifest["assets"]:
            payload = media[asset["path"]]
            assert len(payload) == asset["bytes"], f"Wrong declared size: {asset['path']}"
            assert hashlib.sha256(payload).hexdigest() == asset["sha256"], f"Wrong hash: {asset['path']}"
        assert len(bundle.namelist()) == len(media) + 1, "Unexpected archive entries"
        return manifest, media


def negative_fixtures(folder):
    for name in ("Invalid original checksum", "Duplicate clip ID"):
        manifest, media = archive(folder / "First cut.tapecut")
        if name == "Invalid original checksum":
            manifest["assets"][0]["sha256"] = "0" * 64
        else:
            project = manifest["project"]
            project["clips"].append(project["clips"][0])
        with zipfile.ZipFile(folder / f"{name}.tapecut", "w", zipfile.ZIP_DEFLATED) as out:
            out.writestr("manifest.json", json.dumps(manifest))
            for path, payload in media.items():
                out.writestr(path, payload)
    manifest, media = archive(folder / "First cut.tapecut")
    with zipfile.ZipFile(folder / "First cut deflated.tapecut", "w", zipfile.ZIP_DEFLATED) as out:
        out.writestr("manifest.json", json.dumps(manifest))
        for path, payload in media.items():
            out.writestr(path, payload)

    if (folder / "Station.mp4").exists():
        for stream, name in ((1, "Video stream 1"), (0, "Invalid video stream 0")):
            manifest, _ = archive(folder / "First cut.tapecut")
            project = manifest["project"]
            project["name"] = name
            project["sources"][0].update(name="Station.mp4", streamIndex=stream, codec="aac")
            path = "media/station.mp4"
            payload = (folder / "Station.mp4").read_bytes()
            manifest["assets"][0].update(
                path=path, bytes=len(payload), sha256=hashlib.sha256(payload).hexdigest(), mimeType="video/mp4"
            )
            with zipfile.ZipFile(folder / f"{name}.tapecut", "w", zipfile.ZIP_STORED) as out:
                out.writestr("manifest.json", json.dumps(manifest))
                out.writestr(path, payload)


def entity_ids(project):
    return {project["id"], *(entity["id"] for key in ("tracks", "sources", "clips") for entity in project[key])}


def clip_semantics(manifest):
    project = manifest["project"]
    tracks = {track["id"]: track for track in project["tracks"]}
    sources = {source["id"]: source for source in project["sources"]}
    assets = {asset["id"]: asset for asset in manifest["assets"]}
    clip, = project["clips"]
    source = sources[clip["sourceId"]]
    track = tracks[clip["trackId"]]
    asset = assets[source["assetId"]]
    return (
        {k: v for k, v in clip.items() if k not in {"id", "sourceId", "trackId"}},
        {k: source[k] for k in ("name", "channels", "durationFrames", "streamIndex")},
        {k: v for k, v in track.items() if k not in {"id", "color"}},
        {k: asset[k] for k in ("bytes", "sha256")},
        {k: project[k] for k in ("name", "revision", "sampleRate", "masterGain", "loop")},
    )


def verify_archives(original, outputs, project_ids_only):
    source_manifest, source_media = archive(original)
    seen_ids = entity_ids(source_manifest["project"])
    project_ids = {source_manifest["project"]["id"]}
    expected = clip_semantics(source_manifest)
    for output in outputs:
        manifest, media = archive(output)
        assert list(source_media.values()) == list(media.values()), "Original contents changed"
        assert clip_semantics(manifest) == expected, f"Project semantics changed in {output}"
        ids = entity_ids(manifest["project"])
        project_id = manifest["project"]["id"]
        assert project_id not in project_ids, f"Project ID reused in {output}"
        project_ids.add(project_id)
        if not project_ids_only:
            assert len(ids) == 4 and seen_ids.isdisjoint(ids), f"Local IDs were reused in {output}"
            seen_ids.update(ids)
        assert manifest["project"]["tracks"][0]["color"].lower() == "#9775ff"
        id_detail = "project ID" if project_ids_only else "project, clip, track and source IDs"
        print(f"{output.name}: independent {id_detail}, matching frames, verified original")


def verify_video_archive(video, output):
    manifest, media = archive(output)
    source, = manifest["project"]["sources"]
    assert source["streamIndex"] == 1, f"Video-only stream {source['streamIndex']} declared as audio"
    assert source["durationFrames"] == 576000 and source["channels"] == 2, source
    assert list(media.values()) == [video.read_bytes()], "Video original changed during exchange"
    print(f"{output.name}: 576000 decoded audio frames, AAC container stream 1 preserved, verified original")


def read_pcm(path, expected_frames):
    with wave.open(str(path), "rb") as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()) == (
            2, 2, 48000, expected_frames
        ), f"Wrong PCM layout in {path}: {wav.getparams()}"
        samples = array.array("h", wav.readframes(expected_frames))
    if sys.byteorder != "little":
        samples.byteswap()
    assert len(samples) == expected_frames * 2
    return samples


def verify_wav(station, rendered, normalized):
    original = read_pcm(station, 576000)
    output = read_pcm(rendered, 432000)
    assert max(map(abs, output[:576000])) <= 1, "Signal before clip begins at frame 288000"
    scale = 32767 / 32768
    if normalized:
        scale = 32767 * (10 ** (-1 / 20)) / max(map(abs, original[288000:576000]))
    max_error = 0
    for frame in range(144000):
        ramp = min(1, frame / 192, (144000 - frame) / 192)
        for channel in range(2):
            expected = original[(frame + 144000) * 2 + channel] * scale * ramp
            actual = output[(frame + 288000) * 2 + channel]
            max_error = max(max_error, abs(expected - actual))
    assert max_error <= 1.51, f"PCM differs from fixture beyond dither and rounding: {max_error}"
    gain = "−1 dBFS normalization" if normalized else "unity gain"
    print(f"{rendered.name}: 432000 frames, exact placement/offset, boundary ramps, {gain}, {max_error:.2f} LSB max error")


def verify_tail(rendered, reference_wav):
    samples = read_pcm(rendered, 48000)
    # Exclude the cut boundaries. The preceding 3599 seconds have a different tone.
    left = samples[9600:86400:2]
    right = samples[9601:86400:2]

    def magnitude(frequency):
        angle = 2 * math.pi * frequency / 48000
        sine = sum(sample * math.sin(angle * index) for index, sample in enumerate(left))
        cosine = sum(sample * math.cos(angle * index) for index, sample in enumerate(left))
        return math.hypot(sine, cosine) * 2 / len(left)

    tail, earlier = magnitude(739), magnitude(192)
    assert tail > 500 and tail > 30 * earlier, f"Wrong source region: tail={tail:.0f}, earlier={earlier:.0f}"
    assert max(abs(l - r) for l, r in zip(left, right)) <= 2, "Decoded mono is not centered"
    print(f"{rendered.name}: exact 48000-frame export with 739 Hz tail marker and matched stereo channels")
    if reference_wav is not None:
        with wave.open(str(reference_wav), "rb") as wav:
            assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()) == (
                1, 2, 48000, 172800000
            )
            wav.setpos(172752000)
            reference = array.array("h", wav.readframes(48000))
        if sys.byteorder != "little":
            reference.byteswap()
        max_error = 0
        for frame, source_sample in enumerate(reference):
            boundary = min(1, frame / 240, (48000 - frame) / 240)
            gain = math.sin(boundary * math.pi / 2) * (32767 / 32768)
            max_error = max(max_error, *(abs(samples[frame * 2 + ch] - source_sample * gain) for ch in range(2)))
        assert max_error <= 1.51, f"Tail PCM differs beyond dither and rounding: {max_error}"
        print(f"Unity gain and exact tail samples match the original within {max_error:.2f} LSB including dither")


def make_long_wav(path):
    """Write one hour of mono PCM16, using a sparse file for the silent prefix."""
    rate = 48000
    seconds = 3600
    data_bytes = seconds * rate * 2
    marker = array.array("h", (
        round(6000 * math.sin(2 * math.pi * 739 * index / rate)) for index in range(rate)
    ))
    if sys.byteorder != "little":
        marker.byteswap()
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI", b"RIFF", data_bytes + 36, b"WAVE", b"fmt ", 16,
        1, 1, rate, rate * 2, 2, 16, b"data", data_bytes,
    )
    with path.open("xb") as wav:
        wav.write(header)
        wav.seek(len(header) + (seconds - 1) * rate * 2)
        wav.write(marker.tobytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("prepare")
    prepare.add_argument("folder", type=Path)
    compare = commands.add_parser("archives")
    compare.add_argument("original", type=Path)
    compare.add_argument("outputs", type=Path, nargs="+")
    compare.add_argument("--project-ids-only", action="store_true",
                         help="Allow track and clip IDs to be reused across projects")
    pcm = commands.add_parser("wav")
    pcm.add_argument("station", type=Path)
    pcm.add_argument("rendered", type=Path)
    pcm.add_argument("--normalized", action="store_true")
    video = commands.add_parser("video")
    video.add_argument("original", type=Path)
    video.add_argument("output", type=Path)
    tail = commands.add_parser("tail")
    tail.add_argument("rendered", type=Path)
    tail.add_argument("--reference-wav", type=Path, help="Compare unity-gain output against one-hour PCM fixture")
    sparse = commands.add_parser("long-wav")
    sparse.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.command == "prepare":
        negative_fixtures(args.folder)
    elif args.command == "archives":
        verify_archives(args.original, args.outputs, args.project_ids_only)
    elif args.command == "video":
        verify_video_archive(args.original, args.output)
    elif args.command == "tail":
        verify_tail(args.rendered, args.reference_wav)
    elif args.command == "long-wav":
        make_long_wav(args.output)
    else:
        verify_wav(args.station, args.rendered, args.normalized)
