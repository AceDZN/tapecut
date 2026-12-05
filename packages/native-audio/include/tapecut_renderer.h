#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
    TAPECUT_SAMPLE_RATE = 48000,
    TAPECUT_CHANNELS = 2,
    TAPECUT_BLOCK_FRAMES = 1024,
    TAPECUT_DECLICK_FRAMES = 192,
};

typedef struct {
    uint32_t source;
    uint32_t track;
    int64_t timeline_start;
    int64_t source_start;
    int64_t frames;
    int64_t fade_in;
    int64_t fade_out;
    float gain;
} TapeCutClip;

typedef struct TapeCutPlan TapeCutPlan;

// Supplies exactly frames of canonical stereo float samples. Return nonzero on success.
typedef int (*TapeCutRead)(void* context, uint32_t source, int64_t start,
                           size_t frames, float* output);
typedef int (*TapeCutProgress)(void* context, int pass, int64_t done, int64_t total);

// Track gains are effective gains, with audibility resolved by the plan compiler.
// A plan is immutable. Create and release it outside device output callbacks.
TapeCutPlan* tapecut_plan_create(const TapeCutClip* clips, size_t clip_count,
                                const float* tracks, size_t track_count, float master_gain);
void tapecut_plan_destroy(TapeCutPlan* plan);

// Render a block within a half-open window. A read failure clears the full block.
// This performs no allocation. Real-time callers must supply a real-time-safe reader.
int tapecut_mix(const TapeCutPlan* plan, TapeCutRead read, void* context,
                int64_t window_start, int64_t window_end, int64_t block_start,
                size_t frames, float* output);

// Render the same samples as tapecut_mix, plus left/right peaks of each track's
// summed contribution after track and master gain. Supply track_count * 2
// floats for peaks and track_count * frames * 2 floats for caller-owned scratch.
// Track order matches the gain array at plan creation. Buffers may not alias.
int tapecut_mix_with_meters(const TapeCutPlan* plan, TapeCutRead read, void* context,
                            int64_t window_start, int64_t window_end, int64_t block_start,
                            size_t frames, float* output, float* stereo_track_peaks,
                            size_t track_count, float* scratch);

// Write a WAV with deterministic TPDF dither. Progress may be null, or may return zero
// to cancel. The caller owns staging, atomic promotion, and final naming.
int tapecut_write_wav(const TapeCutPlan* plan, TapeCutRead read, void* context,
                      int64_t start, int64_t end, int normalize, double ceiling_db, const char* path,
                      TapeCutProgress progress, void* progress_context,
                      double* applied_gain);

// Resume a worker after process death. The caller derives key (64 hex characters)
// from immutable settings, renderer version and original content hashes. Use
// the same private path/checkpoint pair until final promotion or cancellation.
int tapecut_write_wav_checkpointed(const TapeCutPlan* plan, TapeCutRead read, void* context,
                      int64_t start, int64_t end, int normalize, double ceiling_db, const char* path,
                      const char* checkpoint, const char* key, TapeCutProgress progress,
                      void* progress_context, double* applied_gain);
int64_t tapecut_checkpoint_frames(const char* checkpoint, const char* key);

// Convert a seekable raw little-endian float PCM file to interleaved 48 kHz stereo.
// Return the number of output frames or zero on failure. Peaks are unsigned
// magnitudes over contiguous, uniformly spaced ranges in the converted audio.
int64_t tapecut_prepare_pcm_file(const char* input, const char* output,
                                 int source_rate, int source_channels,
                                 float* peaks, size_t peak_count);

// Identical conversion with optional cancellation between groups of complete blocks.
int64_t tapecut_prepare_pcm_file_interruptible(const char* input, const char* output,
                                               int source_rate, int source_channels,
                                               float* peaks, size_t peak_count,
                                               TapeCutProgress progress, void* progress_context);

#ifdef __cplusplus
}
#endif
