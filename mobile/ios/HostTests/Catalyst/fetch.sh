#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C LANG=C

scratch="${TAPECUT_CATALYST_BUILD_DIR:-${TMPDIR:-/tmp}/tapecut-apple-runtime}"
mkdir -p "$scratch"
cd -- "$scratch"

maven=https://repo.maven.apache.org/maven2
react=0.85.3
hermes=250829098.0.10
react_path="$maven/com/facebook/react/react-native-artifacts/$react/react-native-artifacts-$react"
hermes_path="$maven/com/facebook/hermes/hermes-ios/$hermes/hermes-ios-$hermes"
fetch() {
  local name="$1" sha="$2" url="$3"
  local archive="$name.tar.gz"
  if [[ ! -f "$archive" ]]; then
    curl --fail --location --retry 2 --output "$archive.download" "$url"
    printf '%s  %s\n' "$sha" "$archive.download" | shasum -a 256 -c
    mv "$archive.download" "$archive"
  fi
  printf '%s  %s\n' "$sha" "$archive" | shasum -a 256 -c
  mkdir -p "$name"
  tar -xzf "$archive" -C "$name"
}
fetch core bffa15d491a7d938a304bdbf0f8391ffcac29e7de54a3be53209b4557879a3f3 \
  "$react_path-reactnative-core-release.tar.gz"
fetch dependencies e5f311bb17d10930d323a74b3e5f2a30021d25faddd08839157a59961d481d81 \
  "$react_path-reactnative-dependencies-release.tar.gz"
fetch hermes 23f8f1b2f771a76e66c81be7d5bae82fb9e58eef18b597de3718bffad7adab51 \
  "$hermes_path-hermes-ios-release.tar.gz"
