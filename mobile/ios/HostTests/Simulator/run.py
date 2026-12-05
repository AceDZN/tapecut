#!/usr/bin/env python3
"""Build the iOS workspace and verify it on one already-booted, explicitly named iPhone."""

import argparse
import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
IOS = HERE.parents[1]
CACHE = Path(
    os.environ.get("TAPECUT_SIM_BUILD_DIR", IOS / "build/SimulatorVerification")
).resolve()
PRODUCTS = CACHE / "DerivedData/Build/Products"
APP_ID = "org.tapecut.mobile"
PRECISION_SCREENS = {
    "projects",
    "arrange-night-bus",
    "sampler-station-3s-6s",
    "placement-result",
    "mix",
    "export-ready",
}
DEMO_SCREENS = {"demo-projects", "demo-arrange", "demo-sampler", "demo-mix", "demo-export-ready"}
ALLOWED_SCREENS = PRECISION_SCREENS | DEMO_SCREENS | {"export-ready-placement"}
TEST_METHODS = {
    "precision": "testImportPlaceReopenAndExport",
    "demo": "testTrustTheProcessDemo",
}


def run(*command, **options):
    return subprocess.run(list(map(str, command)), check=True, **options)


def output(*command):
    return run(*command, capture_output=True, text=True).stdout.strip()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2) + "\n")


def setup_pods():
    env = os.environ.copy()
    tools_root = Path.home() / "Library/Caches/TapeCut/ios-build-tools"
    if "BUNDLE_GEMFILE" not in env and (tools_root / "Gemfile").is_file():
        env.update(
            BUNDLE_GEMFILE=str(tools_root / "Gemfile"),
            BUNDLE_PATH=str(tools_root / "gems"),
        )
        ruby = "/opt/homebrew/Library/Homebrew/vendor/portable-ruby/current/bin"
        env["PATH"] = ruby + os.pathsep + env["PATH"]
    env.update(LANG="en_US.UTF-8", LC_ALL="en_US.UTF-8")
    run("xcrun", "--sdk", "iphonesimulator", "--show-sdk-path")
    run("bundle", "exec", "pod", "install", cwd=IOS, env=env)


def build(ui_test_only=False):
    app = PRODUCTS / "Release-iphonesimulator/TapeCut.app"
    bundle = app / "main.jsbundle"
    previous_bundle = digest(bundle) if ui_test_only else None
    CACHE.mkdir(parents=True, exist_ok=True)
    plist = plistlib.loads((IOS / "TapeCut/Info.plist").read_bytes())
    plist["UIFileSharingEnabled"] = True
    sim_plist = CACHE / "SimulatorVerification-Info.plist"
    sim_plist.write_bytes(plistlib.dumps(plist))
    run(
        "xcodebuild",
        "-workspace",
        IOS / "TapeCut.xcworkspace",
        "-scheme",
        "TapeCut",
        "-jobs",
        "3",
        "-configuration",
        "Release",
        "-sdk",
        "iphonesimulator",
        "-destination",
        "generic/platform=iOS Simulator",
        "-derivedDataPath",
        CACHE / "DerivedData",
        "TAPECUT_APP_INFO_PLIST=" + str(sim_plist),
        "ARCHS=" + os.uname().machine,
        "ONLY_ACTIVE_ARCH=YES",
        "EXTRA_PACKAGER_ARGS=--max-workers 2",
        "CODE_SIGN_IDENTITY=-",
        "DEVELOPMENT_TEAM=",
        *(["SKIP_BUNDLING=1"] if ui_test_only else []),
        "build-for-testing",
    )
    if previous_bundle is not None and digest(bundle) != previous_bundle:
        raise RuntimeError(
            "A test-only rebuild changed the previously verified JavaScript bundle."
        )
    if not bundle.is_file() or not plistlib.loads(
        (app / "Info.plist").read_bytes()
    ).get("UIFileSharingEnabled"):
        raise RuntimeError(
            "The built simulator app is missing its bundled JS or Files staging setting in Info.plist."
        )
    return app


def booted_iphone(udid):
    udid = str(uuid.UUID(udid)).upper()
    for runtime, devices in json.loads(
        output("xcrun", "simctl", "list", "devices", "--json")
    )["devices"].items():
        for device in devices:
            if device["udid"].upper() != udid:
                continue
            if (
                "iOS-" not in runtime
                or "iPhone-" not in device["deviceTypeIdentifier"]
                or device["state"] != "Booted"
            ):
                raise RuntimeError(
                    "The requested device must already be a booted iPhone."
                )
            return runtime, device
    raise RuntimeError("The requested iPhone UDID was not found.")


def capture_requests(udid, data_dir, evidence, child, started):
    seen = set()
    while child.poll() is None:
        for req in data_dir.glob(
            "Containers/Data/Application/*/tmp/TapeCutCapture/request.txt"
        ):
            try:
                if req.stat().st_mtime_ns < started:
                    continue
                name = req.read_text().strip()
            except FileNotFoundError:
                continue
            if name not in ALLOWED_SCREENS:
                raise RuntimeError(f"Unexpected screenshot milestone {name!r}")
            if name in seen:
                continue
            target = evidence / (name + ".png")
            run("xcrun", "simctl", "io", udid, "screenshot", "--type=png", target)
            if target.read_bytes()[:8] != b"\x89PNG\r\n\x1a\n":
                raise RuntimeError(f"simctl did not produce a PNG for {name}")
            seen.add(name)
            ack = req.with_name("ack.txt")
            pending = req.with_name("ack.pending")
            pending.write_text(name)
            pending.replace(ack)
        time.sleep(0.15)
    return seen


def test(udid, evidence, xctestrun=None, app_path=None, journey="both"):
    runtime, device = booted_iphone(udid)
    udid = device["udid"]
    app = (
        app_path.resolve()
        if app_path
        else PRODUCTS / "Release-iphonesimulator/TapeCut.app"
    )
    tests = [
        path
        for path in (
            [xctestrun.resolve()] if xctestrun else PRODUCTS.glob("*.xctestrun")
        )
        if "TapeCutSimulatorUITests" in str(plistlib.loads(path.read_bytes()))
    ]
    if len(tests) != 1:
        raise RuntimeError(
            f"Expected one TapeCut xctestrun under {PRODUCTS}, found {tests}"
        )
    evidence = evidence.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    CACHE.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="journey-", dir=CACHE))
    info = plistlib.loads((app / "Info.plist").read_bytes())
    write_json(
        evidence / "host.json",
        {
            "device": device,
            "runtime": runtime,
            "xcode": output("xcodebuild", "-version"),
            "simulatorSDK": output(
                "xcrun", "--sdk", "iphonesimulator", "--show-sdk-version"
            ),
            "macOS": output("sw_vers", "-productVersion"),
            "appVersion": info["CFBundleShortVersionString"],
            "appBuild": info["CFBundleVersion"],
            "app": str(app),
            "xctestrun": str(tests[0]),
            "xcresult": str(work / "journey.xcresult"),
            "bundleId": info["CFBundleIdentifier"],
            "configuration": "Release",
            "capture": "xcrun simctl io UDID screenshot --type=png",
        },
    )
    run("xcrun", "simctl", "install", udid, app)
    container = Path(
        output("xcrun", "simctl", "get_app_container", udid, APP_ID, "data")
    )
    docs = container / "Documents"
    docs.mkdir(exist_ok=True)
    fixtures = work / "Fixtures"
    precision = journey in {"both", "precision"}
    demo = journey in {"both", "demo"}
    if precision:
        run(sys.executable, HERE / "fixtures.py", "generate", fixtures)
        for name in ["Night bus.tapecut", "Station.wav"]:
            source, dest = fixtures / name, docs / name
            if dest.exists() and digest(dest) != digest(source):
                raise RuntimeError(f"Another file already exists at {dest}")
            if not dest.exists():
                shutil.copy2(source, dest)
    expected_files = []
    if precision:
        expected_files.append(docs / "First cut.wav")
    if demo:
        expected_files.append(docs / "Trust the Process.wav")
    for saved in expected_files:
        if saved.exists():
            raise RuntimeError(f"Preserve the previous export before testing again: {saved}")
    cmd = [
        "xcodebuild",
        "test-without-building",
        "-xctestrun",
        str(tests[0]),
        "-destination",
        "platform=iOS Simulator,id=" + udid,
        "-parallel-testing-enabled",
        "NO",
        # Keep XCTest logs, screenshots and the xcresult. A system-wide
        # sysdiagnose after an assertion can stall the dedicated simulator.
        "-collect-test-diagnostics",
        "never",
        "-resultBundlePath",
        str(work / "journey.xcresult"),
    ]
    if journey != "both":
        cmd.append("-only-testing:TapeCutSimulatorUITests/TapeCutSimulatorUITests/" + TEST_METHODS[journey])
    started = time.time_ns()
    with (
        (evidence / "xctest.log").open("w") as log,
        subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT) as child,
    ):
        try:
            seen = capture_requests(
                udid, Path(device["dataPath"]), evidence, child, started
            )
        except BaseException:
            child.terminate()
            raise
    if child.returncode:
        raise RuntimeError(
            f"XCUITest exited {child.returncode}; see {evidence}/xctest.log"
        )
    expected = (PRECISION_SCREENS if precision else set()) | (DEMO_SCREENS if demo else set())
    if expected - seen:
        raise RuntimeError(f"Missing simulator screenshots: {sorted(expected - seen)}")
    # Xcode may reinstall the app before launching the test. Resolve its current data container.
    container = Path(
        output("xcrun", "simctl", "get_app_container", udid, APP_ID, "data")
    )
    media = verify_precision(container, fixtures, evidence, started) if precision else []
    if demo:
        recording = container / "Documents/Trust the Process.wav"
        run(sys.executable, HERE / "verify_demo.py", container, evidence, "--wav", recording)
        media.append(recording)
    for path in media:
        shutil.copy2(path, evidence / path.name)
    write_json(
        evidence / "checksums.json",
        {
            p.name: digest(p)
            for p in sorted(evidence.glob("*.png")) + media
        },
    )


def verify_precision(container, fixtures, evidence, started):
    saved = container / "Documents/First cut.wav"
    if not saved.is_file():
        raise RuntimeError(f"Expected the system Files export at {saved}")
    support = container / "Library/Application Support/TapeCut"
    db = support / "projects.sqlite"
    encoded = [
        p
        for p in (support / "Exports").glob("*/Night bus.mp3")
        if p.stat().st_mtime_ns >= started
    ]
    if len(encoded) != 1:
        raise RuntimeError(f"Expected one new Night bus MP3, found {encoded}")
    for label, args in [
        (
            "saved-wave",
            [
                "verify-export",
                str(saved),
                "--scenario",
                "placement",
                "--station",
                str(fixtures / "Station.wav"),
                "--no-normalize",
            ],
        ),
        (
            "rendered-mp3",
            [
                "verify-export",
                str(encoded[0]),
                "--scenario",
                "night-bus",
                "--bundle",
                str(fixtures / "Night bus.tapecut"),
            ],
        ),
        (
            "project",
            [
                "verify-project",
                str(db),
                "--project",
                "First cut",
                "--placement",
                "present",
            ],
        ),
    ]:
        (evidence / (label + ".txt")).write_text(
            output(sys.executable, HERE / "fixtures.py", *args) + "\n"
        )
    return [saved, encoded[0]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("pods")
    compile_command = commands.add_parser("build")
    compile_command.add_argument(
        "--ui-test-only",
        action="store_true",
        help="rebuild an XCTest change with the existing verified app JavaScript bundle",
    )
    verify = commands.add_parser("test")
    verify.add_argument("udid")
    verify.add_argument("--journey", choices=["both", *TEST_METHODS], default="both",
                        help="run both journeys or a single verified scenario")
    verify.add_argument(
        "--app",
        type=Path,
        help="install the signed app referenced by a custom xctestrun",
    )
    verify.add_argument(
        "--xctestrun", type=Path, help="use a specific XCTest build specification"
    )
    verify.add_argument(
        "evidence",
        type=Path,
        help="new directory for original raw screenshots, logs and saved media",
    )
    args = parser.parse_args()
    if args.action == "pods":
        setup_pods()
    elif args.action == "build":
        build(args.ui_test_only)
    else:
        test(args.udid, args.evidence, args.xctestrun, args.app, args.journey)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
