#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd -- "$script_dir/../../.." && pwd)
scratch_base=${TAPECUT_HOST_TESTS_DIR:-${TMPDIR:-/tmp}}
mkdir -p "$scratch_base"
scratch=$(mktemp -d "$scratch_base/tapecut-ios-check.XXXXXX")
scratch=$(cd -- "$scratch" && pwd)
# Compile one source snapshot so other work on the shared checkout cannot make
# the compiler read half of one revision and half of another.
native="$scratch/code/mobile/ios/TapeCut/Native"
database="$scratch/code/mobile/ios/TapeCut/Database/TapeCutDatabase.swift"
shared="$scratch/code/packages/native-audio"
mkdir -p "$native" "$(dirname "$database")" "$shared"/{include,src,mp3}
cp "$repo/mobile/ios/TapeCut/Native"/TapeCut* "$native/"
cp "$repo/mobile/ios/TapeCut/Database/TapeCutDatabase.swift" "$database"
cp "$repo/packages/native-audio/include/"*.h "$shared/include/"
cp "$repo/packages/native-audio/src/"* "$shared/src/"
cp "$repo/packages/native-audio/mp3/encoder.h" "$shared/mp3/"
cp "$script_dir/Verify.swift" "$script_dir/ProviderCancellation.swift" "$scratch/"
sdk=$(xcrun --sdk macosx --show-sdk-path)
flags=()

# Some CLT updates leave both the old implicit and new explicit SwiftBridging
# module maps installed. Mask the duplicate in the test compiler's virtual
# filesystem only, so an affected host does not need system file changes.
clt=$(xcode-select -p)
bridge="$clt/usr/include/swift"
if [[ -f "$bridge/module.modulemap" && -f "$bridge/bridging.modulemap" ]] &&
  grep -q "module SwiftBridging" "$bridge/module.modulemap" &&
  grep -q "module SwiftBridging" "$bridge/bridging.modulemap"; then
  python3 - "$bridge/module.modulemap" "$scratch" <<'PY'
import json
import pathlib
import sys
legacy = sys.argv[1]
scratch = pathlib.Path(sys.argv[2])
empty = scratch / 'empty.modulemap'
empty.touch()
(scratch / 'overlay.json').write_text(json.dumps({
    'version': 0,
    'roots': [{'type': 'file', 'name': legacy, 'external-contents': str(empty)}]
}))
PY
  flags+=(-vfsoverlay "$scratch/overlay.json" -Xcc -ivfsoverlay -Xcc "$scratch/overlay.json")
fi
swift_flags=()
if [[ ${#flags[@]} -gt 0 ]]; then swift_flags=("${flags[@]}"); fi

"$repo/mobile/ios/scripts/build-encoder.sh" --host
encoder="$repo/mobile/ios/build/Encoder/host"
xcrun --sdk macosx clang++ -std=c++20 -O2 -c -I"$shared/include" \
  "$shared/src/tapecut_renderer.cpp" -o "$scratch/mixer.o"
xcrun --sdk macosx clang++ -std=c++20 -fobjc-arc -O2 -c \
  "$native/TapeCutPlayback.mm" -o "$scratch/playback.o"

xcrun --sdk macosx swiftc ${swift_flags[@]+"${swift_flags[@]}"} -sdk "$sdk" -O -parse-as-library \
  -import-objc-header "$native/TapeCutBridging.h" \
  "$database" "$native"/TapeCut{Store,Assets,Decoder,Render,Export,Bundle,Zip,Documents,ImportJobs,Transport}.swift \
  "$scratch/Verify.swift" "$scratch/ProviderCancellation.swift" "$scratch/mixer.o" "$scratch/playback.o" \
  -F"$encoder" -framework TapeCutMP3 -lsqlite3 -lz -lc++ -framework AVFoundation \
  -Xlinker -rpath -Xlinker "$encoder" -o "$scratch/verify"

ditto "$repo/public/demo/trust-the-process" "$scratch/trust-the-process"
python3 "$repo/packages/audio-fixtures/generate.py" "$scratch/fixtures" --video
ffmpeg -y -hide_banner -loglevel error -i "$scratch/fixtures/Door.wav" \
  -c:a aac -b:a 128k "$scratch/fixtures/Door.m4a"
ffmpeg -y -hide_banner -loglevel error -i "$scratch/fixtures/Door.wav" \
  -c:a libmp3lame -q:a 3 "$scratch/fixtures/Door.mp3"
ffmpeg -y -hide_banner -loglevel error -i "$scratch/fixtures/Door.wav" \
  -c:a libmp3lame -b:a 192k "$scratch/fixtures/CBR.mp3"
ffmpeg -y -hide_banner -loglevel error -f lavfi -i color=c=black:s=64x64:d=1 \
  -c:v mpeg4 "$scratch/fixtures/No audio.mov"
printf 'file damaged on purpose' > "$scratch/fixtures/Corrupt.wav"

python3 - "$scratch/fixtures" <<'PY'
from pathlib import Path
import io, struct, sys, wave, zipfile
root = Path(sys.argv[1])
pcm = bytearray(44_100 * 3 * 2)
for frame in (4_410, 66_150, 131_859):
    struct.pack_into('<h', pcm, frame * 2, 28_000)
with wave.open(str(root/'Impulse.wav'), 'wb') as file:
    file.setparams((1, 2, 44_100, 0, 'NONE', 'not compressed'))
    file.writeframes(pcm)

class NonSeekable(io.BytesIO):
    def seek(self, *args):
        raise io.UnsupportedOperation
    def tell(self):
        raise io.UnsupportedOperation

with zipfile.ZipFile(root/'First cut.tapecut') as fi:
    with zipfile.ZipFile(root/'Deflate.tapecut', 'w', compression=zipfile.ZIP_DEFLATED) as fo:
        for name in fi.namelist():
            fo.writestr(name, fi.read(name))
    with zipfile.ZipFile(root/'Unsafe.tapecut', 'w') as fo:
        for name in fi.namelist():
            fo.writestr(name, fi.read(name))
        fo.writestr('../unsafe.wav', b'invalid member')
    payload = NonSeekable()
    with zipfile.ZipFile(payload, 'w', compression=zipfile.ZIP_DEFLATED) as out:
        for name in fi.namelist():
            out.writestr(name, fi.read(name))
    (root/'Streaming descriptor.tapecut').write_bytes(payload.getvalue())
PY
ffmpeg -y -hide_banner -loglevel error -i "$scratch/fixtures/Impulse.wav" \
  -c:a libmp3lame -q:a 3 "$scratch/fixtures/Impulse.mp3"

"$scratch/verify" provider-cancellation "$scratch/fixtures" "$scratch/data-provider"
"$scratch/verify" prepare "$scratch/fixtures" "$scratch/data"
"$scratch/verify" reopen "$scratch/fixtures" "$scratch/data"
"$scratch/verify" garbage-collection "$scratch/fixtures" "$scratch/data-gc"
decoded=$(ffmpeg -hide_banner -loglevel error \
  -i "$scratch/data/support/Exports/host-selection-mp3/host-selection-mp3.mp3" -f s16le - | wc -c | tr -d ' ')
[[ "$decoded" == 576000 ]] || { echo "MP3 gapless decoded PCM length was $decoded bytes"; exit 1; }
printf 'Gapless LAME export decoded to 144,000 stereo frames.\n'

python3 - "$scratch" <<'PY'
from pathlib import Path
import json, subprocess, sys, time

root = Path(sys.argv[1])
for suffix in ('', '-aac'):
    mode = 'interrupt' + suffix
    job = 'host-interrupted' + suffix + '-wav'
    journal = root/'data/support/Jobs'/(job + '.json')
    command = [str(root/'verify'), mode, str(root/'fixtures'), str(root/'data')]
    proc = subprocess.Popen(command)
    try:
        deadline = time.monotonic() + 35
        while proc.poll() is None and time.monotonic() < deadline:
            try:
                checkpoint = json.loads(journal.read_text())
                if checkpoint.get('phase') == 'Rendering' and checkpoint.get('position', 0) >= 96_000:
                    proc.kill()
                    break
            except FileNotFoundError:
                pass
            time.sleep(.003)
        if proc.wait(timeout=5) != -9:
            raise SystemExit("Renderer completed before the SIGKILL checkpoint condition was observed.")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()

    # Read the checkpoint after the killed process closed so we compare the
    # exact durable prefix, even if it committed another block before SIGKILL.
    written = json.loads(journal.read_text())['position']
    folder = root/'data/support/Exports'/job
    with (folder/'.audio.partial').open('rb') as file:
        original = file.read(44 + written * 4)
    if not suffix:
        subprocess.run(['ditto', str(root/'data'), str(root/'data-corrupt')], check=True)
    subprocess.run([str(root/'verify'), 'resume' + suffix, str(root/'fixtures'), str(root/'data')], check=True)
    with (folder/(job + '.wav')).open('rb') as file:
        assert file.read(len(original)) == original, 'durable checkpoint PCM changed while resuming'
    print('Preserved', written, 'durable PCM frames for', job, flush=True)
PY
"$scratch/verify" resume-corrupt "$scratch/fixtures" "$scratch/data-corrupt"

if [[ "${1:-}" == "--long" ]]; then
  ffmpeg -y -hide_banner -loglevel error -f lavfi \
    -i sine=frequency=197:sample_rate=48000:duration=3600 \
    -c:a aac -b:a 48k "$scratch/fixtures/One hour.m4a"
  /usr/bin/time -l "$scratch/verify" long "$scratch/fixtures" "$scratch/data-long"
fi

printf 'Native host checks and fixture files are in %s\n' "$scratch"
