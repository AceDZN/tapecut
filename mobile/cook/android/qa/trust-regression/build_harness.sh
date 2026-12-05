#!/usr/bin/env bash
set -euo pipefail
qa_dir="$(cd "$(dirname "$0")" && pwd)"
out="${1:?Pass a temporary build directory}"
mkdir -p "$out/src"
out="$(cd "$out" && pwd)"
cp "$qa_dir/../performance/AndroidManifest.xml" "$out/src/"
cp "$qa_dir/../performance/build_harness.sh" "$out/src/"
python3 - "$qa_dir" "$out" <<'PY'
from pathlib import Path
import sys

qa, out = map(Path, sys.argv[1:])
source = (qa.parent / "performance/Measure.java").read_text()
source = source.replace('if (mode.equals("editing")) checkEditing();', '''
            if (mode.equals("short-regression")) {
                picker("ControlTen.wav");
                checkEditing();
                take("trim-and-transport");
            }
            if (mode.equals("hour-regression") || mode.equals("hour-open-picker")) checkHour();''')
marker = "    private void measureGestures()"
assert source.count(marker) == 1
source = source.replace(marker, (qa / "HarnessMethods.java.inc").read_text() + "\n" + marker)
(out / "src/Measure.java").write_text(source)
PY
bash "$out/src/build_harness.sh" "$out"
