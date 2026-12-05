# TapeCut native audio

The portable C++17 engine owns arrangement mixing, half-open frame windows, fades, four-millisecond boundary ramps, stereo PCM WAV output, and bounded-block resampling. Its C API is declared in [include/tapecut_renderer.h](include/tapecut_renderer.h). Both mobile targets can compile the sources in `src/` directly. The Android bindings live in `mobile/android/app/src/main/cpp/audio/` and `mobile/android/app/src/main/java/com/tapecut/audio/`.

Frame positions use the 48,000 Hz project clock. A clip names its source index, track index, timeline start, source start and frame count. Ends are exclusive. Source samples presented to the mixer are native little-endian stereo float32, with equal left and right samples for mono. Gain values are linear. The platform computes effective track gains after mute and solo. Android follows the existing web rule that a soloed track is audible in solo mode.

Create a plan on a control worker and retain it until all users finish. Render up to 1,024 frames per call, supplying an immutable window and a reader that either provides the entire requested source span or fails the block. The mixer allocates no heap memory during a block. `tapecut_mix_with_meters` returns the same master samples and the two sample peaks for each track after summing its clips and applying track/master gain. Allocate scratch for `track_count * frames * 2` floats and peak storage for `track_count * 2` floats outside the callback. A real-time callback must use a reader that performs no blocking operations. Android reads app-owned PCM on its dedicated output worker and writes to Oboe. It can use AudioTrack when an Oboe stream is unavailable. Neither path hands PCM to React Native.

WAV export measures sample peak first and then streams a second pass to signed stereo PCM16 with deterministic TPDF dither. A silent mix stays silent. Set the ceiling to −1 dBFS for WAV or −1.5 dBFS for a pre-encode PCM intermediate. Use a staging destination and atomically promote it on successful completion.

The Android importer reads PCM WAV directly and delegates compressed media to MediaExtractor and MediaCodec. The default import chooses the first supported audio track. The saved stream index includes every container track in its numbering, including video and subtitles. The full-decode fallback passes extractor gapless metadata through to the codec. For AAC in ISO BMFF, it removes up to 2,048 extra end frames produced by a final complete access unit when those frames extend past the reported track duration.

48 kHz PCM WAV streams from the immutable original. The import verifies the WAV header and can use the original immediately after copying it. A background worker computes exact overview peaks and reports completed coverage. Playback and export use 8,192-frame PCM blocks and a 32-slot native cache, with one-block read-ahead advice to the OS.

On Android API 36 and later, the seek path is gated to the AOSP `c2.android.aac.decoder`, 48 kHz mono or stereo AAC-LC in a nonfragmented ISO BMFF container, a duration of at least 30 seconds, and a contiguous normal-speed presentation with matching priming and duration metadata. Import verifies both head and tail reads before saving `previewAccess: "aac-seek"`. Native playback and export use 96,000-frame AAC pages with bounded preroll. Playback shares a six-page AAC read-ahead pool across adapters. Source overview peaks are prepared asynchronously by reading the original, while waveform tiles and transport can request specific ranges. The waveform reader returns chunks of up to 4,096 frames to the app.

Raw 44.1 and 48 kHz MP3 uses a native frame index for supported streams. TapeCut checks the first and last ranges at import, keeps the compressed original, and seeks it for previews, detailed waveforms, playback and export. The overview measures peaks from the gapless original-rate samples without resampling the whole track. Existing Android sources switch when the indexed frame count and channels match the saved project. The full decoder remains available for other streams.

Unsupported compressed media and WAV at other sample rates use the existing whole-source decoder and band-limited resampler. The canonical float cache has a 512 MiB soft limit, reduced to 256 MiB below 1 GiB of free space. Playback, waveform reads, and exports pin active sources. Pinned files and the most recently used cache entry can exceed the budget. The unpinned entry is still eligible for eviction when free space falls below the required reserve. Full preparation may require both interim decoded PCM and canonical PCM, while already-canonical 48 kHz stereo PCM is reused directly. Provider copies check a 32 MiB free-space reserve before writing and while streaming.

## Fixtures

Run the host fixtures from the repository root.

```sh
c++ -std=c++17 -Wall -Wextra -Werror -fsanitize=address,undefined \
  -Ipackages/native-audio/include \
  packages/native-audio/src/tapecut_renderer.cpp \
  packages/native-audio/src/tapecut_resample.cpp \
  packages/native-audio/tests/renderer_test.cpp -o /tmp/tapecut-audio-test
/tmp/tapecut-audio-test
```

`tests/parity_fixture.cpp` generates integer-derived 48 kHz stereo input and a normalized reference WAV for a 19,544-frame render with overlapping, faded and muted clips. The Android instrumentation runner compiles that fixture with the host C++ toolchain, imports the source WAV through the app decoder and compares the app's exported WAV byte for byte. It also generates an original H.264/AAC MP4 and validates WAV resampling, video extraction, exact selection of an alternate audio stream after cache rebuild, partial import success, copy and resample cancellation, track metering, render cancellation, device playback, loop wrapping and pause.

```sh
packages/native-audio/tests/android/run.sh emulator-5556
```

The runner needs a built and installed TapeCut debug APK, a matching Android debug signing key, JDK 17 or newer, SDK platform 36 and build-tools 36.0.0, a C++17 compiler, and FFmpeg with AAC and H.264 support. It installs a temporary instrumentation package and writes generated media to the target's cache during the test.

Run the optional long-source benchmark on the emulator.

```sh
TAPECUT_LONG_AUDIO=true packages/native-audio/tests/android/run.sh emulator-5556
```

The synthetic 25-minute stereo PCM16 fixture occupies 288,000,044 bytes as an original. On the ARM64 16 KiB Android emulator, direct-source import copied the file and generated coarse peaks in 4,932 ms with zero disk PCM cache. Preparing the same already-local fixture through the full canonical decoder took 12,960 ms and wrote 576,000,000 bytes of canonical PCM. The test verified sample values and frame counts across a late page boundary. The measurement uses a sparse synthetic input and reports different operations separately.

Run the optional AAC comparison and one-hour marker fixture.

```sh
TAPECUT_AAC_SEEK=true TAPECUT_AAC_TAIL=true packages/native-audio/tests/android/run.sh emulator-5556
```

On the ARM64 API 36 emulator with 16 KiB pages, five minutes of mono AAC-LC matched the full Android decoder across all 14,400,000 frames with a maximum absolute sample difference of 0.00009155 and RMS difference of 0.000000204. Random head, middle and tail seeks passed. The late WAV produced by the mix stayed within four PCM16 steps of the complete decode and retained its frame count. Exact asynchronous coarse peaks completed without creating a decoded cache.

The one-hour mono fixture's 11,631,811-byte original imported in 229 ms with zero decoded disk bytes. Head-to-tail-to-head reads and a 24,000-frame late WAV render took 596 ms combined. The tail's native playback advanced with signal. These timings cover generated fixtures on that emulator. The supported device and edit-list matrix remains narrower than Android's full AAC decode matrix.

Run the host fixture for the Android page reader with address and undefined-behavior checks.

```sh
pcm=mobile/android/app/src/main/cpp/audio
c++ -std=c++17 -Wall -Wextra -Werror -fsanitize=address,undefined \
  -I"$pcm" "$pcm/pcm_source.cpp" \
  packages/native-audio/tests/android/pcm_source_test.cpp -o /tmp/tapecut-pcm-source-test
/tmp/tapecut-pcm-source-test
```
