#!/usr/bin/env python3
"""Inspect the running Catalyst verification app through its test-only UIKit probe."""

import argparse
import json
import os
from pathlib import Path
import shutil
import time
import uuid


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=Path.home() / (
        "Library/Containers/org.tapecut.catalyst.verification/Data/Library/Caches/TapeCutHostProbe"
    ))
    actions = parser.add_subparsers(dest="action", required=True)
    snapshot = actions.add_parser("snapshot")
    snapshot.add_argument("image", type=Path)
    snapshot.add_argument("--tree", type=Path)
    activate = actions.add_parser("activate")
    activate.add_argument("label")
    tap = actions.add_parser("tap")
    tap.add_argument("label")
    click = actions.add_parser("click")
    click.add_argument("x", type=float)
    click.add_argument("y", type=float)
    resize = actions.add_parser("resize")
    resize.add_argument("width", type=int)
    resize.add_argument("height", type=int)
    args = parser.parse_args()
    if not args.directory.is_dir():
        parser.error("Probe directory missing. Launch the app with --tapecut-catalyst-probe.")

    request = {"action": args.action, "token": str(uuid.uuid4())}
    if args.action in ("activate", "tap"):
        request["label"] = args.label
    if args.action == "click":
        request.update(x=args.x, y=args.y)
    if args.action == "resize":
        request.update(width=args.width, height=args.height)
    temporary = args.directory / f"request-{request['token']}.json"
    temporary.write_text(json.dumps(request))
    os.replace(temporary, args.directory / "request.json")

    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        try:
            response = json.loads((args.directory / "response.json").read_text())
        except FileNotFoundError:
            response = {}
        if response.get("token") != request["token"]:
            time.sleep(0.1)
            continue
        if args.action == "snapshot":
            if not response.get("captured"):
                parser.error("UIKit failed to capture its window.")
            shutil.copyfile(args.directory / "window.png", args.image)
            if args.tree:
                args.tree.write_text(json.dumps(response, indent=2) + "\n")
        else:
            print(json.dumps(response))
            if args.action in ("click", "tap") and not response.get("posted"):
                parser.error("Found no Fabric touch target for this action.")
            if args.action == "activate" and not response.get("activated"):
                parser.error("The view did not accept accessibility activation.")
        return
    parser.error("The running Catalyst verification app did not respond.")


if __name__ == "__main__":
    main()
