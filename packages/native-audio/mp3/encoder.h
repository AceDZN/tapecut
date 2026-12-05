#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

// Input: seekable 48 kHz stereo PCM16 WAV. Output: empty writable seekable file.
// Callers retain both descriptors. The callback may return 0 to cancel.
// Returns 1 on success, 0 on cancellation, or -1 on I/O/format/encoder failure.
typedef int (*TapeCutEncodeProgress)(void *context, int64_t completed, int64_t total);
int tapecut_encode_mp3(int wav_fd, int mp3_fd, int kbps, TapeCutEncodeProgress progress, void *context);

#ifdef __cplusplus
}
#endif
