#!/usr/bin/env python3
"""Verify local TapeCut Android artifacts without rebuilding or installing them."""

import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZIP_STORED, BadZipFile, ZipFile

ANDROID = "{http://schemas.android.com/apk/res/android}"
APP = "com.tapecut"
SDK_LEVELS = ("29", "36")
PERMISSIONS = {
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PROCESSING",
    "android.permission.POST_NOTIFICATIONS",
    f"{APP}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
}
# ABI directory: (ELF class, e_machine, required page alignment).
ABIS = {
    "arm64-v8a": (2, 183, 16384),
    "armeabi-v7a": (1, 40, 4096),
    "x86": (1, 3, 4096),
    "x86_64": (2, 62, 16384),
}
RUNTIME_LIBS = {
    "libappmodules.so", "libc++_shared.so", "libhermesvm.so", "libmp3lame.so",
    "liboboe.so", "libreactnative.so", "libtapecut_audio.so", "libtapecut_mp3.so",
}
HERMES_MAGIC = bytes.fromhex("c61fbc03c103191f")


def require(condition, explanation):
    if not condition:
        raise ValueError(explanation)


def run(command, environment):
    result = subprocess.run(command, env=environment, capture_output=True, text=True)
    if result.returncode:
        raise ValueError(f"{Path(command[0]).name}: {result.stderr.strip() or result.stdout.strip()}")
    return result.stdout


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inspect_elf(data, abi, member):
    elf_class, machine, minimum = ABIS[abi]
    require(data[:6] == b"\x7fELF" + bytes((elf_class, 1)), f"{member}: wrong ELF class or byte order")
    require(struct.unpack_from("<HH", data, 16) == (3, machine), f"{member}: wrong ELF type or machine")
    if elf_class == 2:
        offset = struct.unpack_from("<Q", data, 32)[0]
        size, count = struct.unpack_from("<HH", data, 54)
        segment = struct.Struct("<IIQQQQQQ")
    else:
        offset = struct.unpack_from("<I", data, 28)[0]
        size, count = struct.unpack_from("<HH", data, 42)
        segment = struct.Struct("<IIIIIIII")
    require(size == segment.size and offset + size * count <= len(data), f"{member}: invalid program headers")
    alignments = []
    for index in range(count):
        fields = segment.unpack_from(data, offset + index * size)
        if fields[0] != 1:  # PT_LOAD
            continue
        file_offset, virtual_address = fields[2:4] if elf_class == 2 else fields[1:3]
        alignment = fields[-1]
        require(
            alignment >= minimum and alignment & (alignment - 1) == 0
            and (virtual_address - file_offset) % alignment == 0,
            f"{member}: invalid PT_LOAD alignment {alignment:#x} (requires {minimum:#x})",
        )
        alignments.append(alignment)
    require(alignments, f"{member}: no PT_LOAD segments")
    return min(alignments)


def inspect_archive(path, prefix, apk, expect_bundle=True):
    libraries = {}
    with ZipFile(path) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), f"{path.name}: duplicate archive members")
        if expect_bundle:
            with archive.open(f"{prefix}assets/index.android.bundle") as stream:
                magic, version = struct.unpack("<8sI", stream.read(12))
            require(magic == HERMES_MAGIC, f"{path.name}: index.android.bundle is not Hermes bytecode")
            print(f"  Hermes bytecode version {version}")
        library_prefix = f"{prefix}lib/"
        for entry in archive.infolist():
            if not entry.filename.startswith(library_prefix) or not entry.filename.endswith(".so"):
                continue
            abi, name = entry.filename.removeprefix(library_prefix).split("/")
            require(abi in ABIS, f"{entry.filename}: unexpected ABI {abi}")
            require(not apk or entry.compress_type == ZIP_STORED, f"{entry.filename}: APK library is compressed")
            data = archive.read(entry)
            alignment = inspect_elf(data, abi, entry.filename)
            libraries.setdefault(abi, {})[name] = (alignment, hashlib.sha256(data).hexdigest())
    return libraries


def report_libraries(libraries):
    for abi, files in sorted(libraries.items()):
        missing = RUNTIME_LIBS - files.keys()
        require(not missing, f"{abi}: missing {', '.join(sorted(missing))}")
        counts = Counter(alignment for alignment, digest in files.values())
        alignments = ", ".join(f"{count} × {alignment // 1024} KiB" for alignment, count in sorted(counts.items()))
        print(f"  {abi}: {len(files)} native libraries, minimum PT_LOAD alignments {alignments}")
    require(libraries.keys() == ABIS.keys(), f"expected all four ABIs, missing {', '.join(sorted(ABIS.keys() - libraries.keys()))}")
    names = [set(files) for files in libraries.values()]
    require(all(items == names[0] for items in names), "ABIs package different native library sets")


def inspect_policy(package, sdk_levels, permissions, debuggable):
    require(package == APP and sdk_levels == SDK_LEVELS, f"expected {APP} at API 29/36")
    require(permissions == PERMISSIONS, f"permission mismatch: added={sorted(permissions - PERMISSIONS)}, missing={sorted(PERMISSIONS - permissions)}")
    require(not debuggable, "manifest permits debugging")
    print(f"  {package}: API {sdk_levels[0]}/{sdk_levels[1]}, non-debuggable")
    print(f"  manifest permissions: {', '.join(sorted(permissions))}")


def inspect_apk(path, tools, environment):
    badging = run([tools / "aapt", "dump", "badging", path], environment)
    permissions = set(re.findall(r"(?m)^uses-permission(?:-sdk-\d+)?: name='([^']+)'", badging))
    inspect_policy(
        re.search(r"(?m)^package: name='([^']+)'", badging).group(1),
        tuple(re.findall(r"(?mi)^(?:sdkVersion|targetSdkVersion):'([^']+)'", badging)),
        permissions,
        "application-debuggable" in badging,
    )
    signature = run([tools / "apksigner", "verify", "--verbose", "--print-certs", path], environment)
    require("Number of signers: 1" in signature and "CN=Android Debug" in signature, "expected one Android Debug signer")
    require("Verified using v2 scheme (APK Signature Scheme v2): true" in signature, "missing verified v2 signature")
    for line in signature.splitlines():
        if "certificate DN:" in line or "certificate SHA-256 digest:" in line:
            print(f"  {line}")
    run([tools / "zipalign", "-c", "-P", "16", "4", path], environment)
    print("  APK ZIP alignment verified with zipalign -P 16")
    report_libraries(inspect_archive(path, "", apk=True))


def inspect_aab(path, tools, java, bundletool, environment):
    bundle = [java / "java", "-jar", bundletool]
    run([*bundle, "validate", f"--bundle={path}"], environment)
    manifest = ET.fromstring(run([*bundle, "dump", "manifest", f"--bundle={path}", "--module=base"], environment))
    sdk = manifest.find("uses-sdk").attrib
    application = manifest.find("application").attrib
    inspect_policy(
        manifest.attrib["package"],
        (sdk[f"{ANDROID}minSdkVersion"], sdk[f"{ANDROID}targetSdkVersion"]),
        {child.attrib[f"{ANDROID}name"] for child in manifest if child.tag.startswith("uses-permission")},
        application.get(f"{ANDROID}debuggable") == "true",
    )
    require(application.get(f"{ANDROID}extractNativeLibs") == "false", "bundle base enables native library extraction")
    config = json.loads(run([*bundle, "dump", "config", f"--bundle={path}"], environment))
    require(
        config["optimizations"]["uncompressNativeLibraries"]["alignment"] == "PAGE_ALIGNMENT_16K",
        "bundletool config is not PAGE_ALIGNMENT_16K",
    )
    with ZipFile(path) as archive:
        require(not any(re.fullmatch(r"META-INF/[^/]+\.(?:SF|RSA|DSA|EC)", member, re.I)
                        for member in archive.namelist()), "unexpected JAR signature records in local AAB")
    jar_status = run([java / "jarsigner", "-verify", path], environment)
    require("jar is unsigned" in jar_status.lower(), "jarsigner did not confirm unsigned bundle")
    print("  unsigned local AAB, PAGE_ALIGNMENT_16K declared")
    libraries = inspect_archive(path, "base/", apk=False)
    report_libraries(libraries)

    with tempfile.TemporaryDirectory(prefix="tapecut-aab-audit-") as folder:
        scratch = Path(folder)
        keystore = scratch / "audit.p12"
        apk_set = scratch / "audit.apks"
        run([java / "keytool", "-genkeypair", "-keystore", keystore, "-storetype", "PKCS12",
             "-storepass", "audit-only", "-keypass", "audit-only", "-alias", "audit",
             "-dname", "CN=TapeCut APK inspection", "-keyalg", "RSA", "-keysize", "2048",
             "-validity", "1"], environment)
        run([*bundle, "build-apks", f"--bundle={path}", f"--output={apk_set}", f"--ks={keystore}",
             "--ks-key-alias=audit", "--ks-pass=pass:audit-only", "--key-pass=pass:audit-only"], environment)
        delivered = {}
        with ZipFile(apk_set) as archive:
            for abi in ABIS:
                member = f"splits/base-{abi.replace('-', '_')}.apk"
                split = scratch / f"{abi}.apk"
                split.write_bytes(archive.read(member))
                run([tools / "zipalign", "-c", "-P", "16", "4", split], environment)
                delivered.update(inspect_archive(split, "", apk=True, expect_bundle=False))
        require(delivered == libraries, "bundletool native APK splits differ from the AAB payload")
    print("  bundletool's four ABI APK splits preserve every ELF byte and pass zipalign -P 16")


def compare_runtime_payloads(apk_path, aab_path):
    with ZipFile(apk_path) as apk, ZipFile(aab_path) as aab:
        members = [name for name in apk.namelist() if name.startswith("lib/") and name.endswith(".so")]
        members.append("assets/index.android.bundle")
        for member in members:
            require(apk.read(member) == aab.read(f"base/{member}"), f"APK/AAB runtime payload differs: {member}")
    print(f"APK and AAB contain identical Hermes bytecode and {len(members) - 1} identical native libraries")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--aab", type=Path, required=True)
    parser.add_argument("--bundletool", type=Path, required=True, help="Standalone bundletool-all JAR")
    parser.add_argument("--sdk", type=Path, default=os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    parser.add_argument("--java-home", type=Path, default=os.environ.get("JAVA_HOME"))
    args = parser.parse_args()
    if not args.java_home:
        parser.error("set JAVA_HOME or pass --java-home")
    java = args.java_home / "bin"
    tools = args.sdk / "build-tools/36.0.0"
    environment = dict(os.environ, JAVA_HOME=str(args.java_home), LANG="C", LC_ALL="C")
    failed = False
    for path, inspect in [
        (args.apk, lambda path: inspect_apk(path, tools, environment)),
        (args.aab, lambda path: inspect_aab(path, tools, java, args.bundletool, environment)),
    ]:
        try:
            digest = sha256(path)
            print(f"{path} SHA-256 {digest}", flush=True)
            inspect(path)
            require(sha256(path) == digest, f"{path.name}: artifact changed during verification")
            print("  PASS", flush=True)
        except (ValueError, KeyError, AttributeError, OSError, BadZipFile, struct.error, ET.ParseError) as exc:
            print(f"  FAIL: {exc}", flush=True)
            failed = True
    if not failed:
        try:
            compare_runtime_payloads(args.apk, args.aab)
        except (ValueError, KeyError, OSError, BadZipFile) as exc:
            print(f"  FAIL: {exc}", flush=True)
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
