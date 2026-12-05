#!/bin/bash
set -euo pipefail
export LC_ALL=C LANG=C
ios_dir="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/tapecut-database.XXXXXX")"
child=''
cleanup() {
  if [[ -n "$child" ]]; then kill "$child" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
overlay=()
clt=/Library/Developer/CommandLineTools/usr/include/swift
if [[ "$(xcode-select -p)" == /Library/Developer/CommandLineTools && -f "$clt/bridging.modulemap" && -f "$clt/module.modulemap" ]]; then
  touch "$work/empty.modulemap"
  cat > "$work/overlay.json" <<JSON
{"version":0,"roots":[{"type":"file","name":"$clt/module.modulemap","external-contents":"$work/empty.modulemap"}]}
JSON
  overlay=(-vfsoverlay "$work/overlay.json" -Xcc -ivfsoverlay -Xcc "$work/overlay.json")
fi
xcrun swiftc "${overlay[@]}" "$ios_dir/TapeCut/Database/TapeCutDatabase.swift" "$ios_dir/Tests/DatabaseCheck.swift" -lsqlite3 -o "$work/check"
"$work/check" write "$work" &
child=$!
for ((attempt=0;attempt<250;attempt++)); do
  [[ -f "$work/receipt" ]] && break
  kill -0 "$child"
  sleep 0.02
done
test -f "$work/receipt"
kill -KILL "$child"
wait "$child" 2>/dev/null || true
child=''
"$work/check" read "$work"
