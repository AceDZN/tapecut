#!/usr/bin/env python3
"""Verify a real Sharesheet receipt against a file independently saved through Android Files."""

import argparse
import hashlib
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("saved", type=Path)
    parser.add_argument("provider_log", type=Path)
    parser.add_argument("protected_original", type=Path)
    args = parser.parse_args()
    report = json.loads(args.receipt.read_text())
    log = args.provider_log.read_text()
    assert "CREATE_REUSED_EXISTING" in log and "WRITE_DENIED" in log, "Failing destination was not exercised"
    assert "UNEXPECTED_DELETE" not in log, "The app deleted a provider-owned destination"
    assert args.protected_original.read_bytes() == b"Preexisting QA document.\n", "Existing destination changed"
    assert report["authority"] == "com.tapecut.exports"
    assert report["readGrant"] is True and report["writeGrant"] is False, "Expected a read-only Android grant"
    assert report["bytes"] == args.saved.stat().st_size and report["bytes"] > 0, "Export sizes differ"
    with args.saved.open("rb") as saved:
        header = saved.read(4)
        saved.seek(0)
        digest = hashlib.sha256()
        for chunk in iter(lambda: saved.read(128 * 1024), b""):
            digest.update(chunk)
    assert report["sha256"] == digest.hexdigest(), "Sharesheet and SAF returned different bytes"
    assert report["headerHex"] == header.hex()
    if report["mimeType"] == "audio/wav":
        assert header == b"RIFF"
    elif report["mimeType"] == "audio/mpeg":
        assert header.startswith(b"ID3") or (header[0] == 0xFF and header[1] & 0xE0 == 0xE0)
    else:
        raise AssertionError(f"Unexpected content type {report['mimeType']}")
    print(f"PASS {report['mimeType']} {report['bytes']} bytes SHA-256 {report['sha256']}")


if __name__ == "__main__":
    main()
