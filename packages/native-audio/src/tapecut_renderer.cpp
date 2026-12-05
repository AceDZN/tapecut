#include "tapecut_renderer.h"

#include <algorithm>
#include "wav_checkpoint.h"
#include <array>
#include <cmath>
#include <cstdio>
#include <limits>
#include <memory>
#include <vector>

namespace {
constexpr double half_pi = 1.57079632679489661923;

struct Voice {
    TapeCutClip clip;
    float gain;
    bool joined_in = false;
    bool joined_out = false;
};

bool valid_gain(float gain) {
    return std::isfinite(gain) && gain >= 0 && gain <= 16;
}

bool valid_extent(int64_t start, int64_t length) {
    return start >= 0 && length > 0 && start <= std::numeric_limits<int64_t>::max() - length;
}

double ramp(int64_t distance) {
    return std::clamp(static_cast<double>(distance) / TAPECUT_DECLICK_FRAMES, 0.0, 1.0);
}

double gain_at(const Voice& voice, int64_t frame, int64_t window_start, int64_t window_end) {
    const auto& clip = voice.clip;
    const int64_t local = frame - clip.timeline_start;
    const int64_t remaining = clip.frames - local;
    const int64_t clip_end = clip.timeline_start + clip.frames;
    double gain = voice.gain;
    if (local < clip.fade_in) gain *= std::sin(half_pi * local / clip.fade_in);
    if (remaining < clip.fade_out) gain *= std::sin(half_pi * remaining / clip.fade_out);
    if (!voice.joined_in && clip.fade_in < TAPECUT_DECLICK_FRAMES) gain *= ramp(local);
    if (!voice.joined_out && clip.fade_out < TAPECUT_DECLICK_FRAMES) gain *= ramp(remaining);
    if (window_start > clip.timeline_start) gain *= ramp(frame - window_start);
    if (window_end < clip_end) gain *= ramp(window_end - frame);
    return gain;
}

bool abut(const TapeCutClip& before, const TapeCutClip& after) {
    return before.track == after.track && before.source == after.source
        && before.timeline_start + before.frames == after.timeline_start
        && before.source_start + before.frames == after.source_start;
}

float finite_sample(float sample) {
    return std::isfinite(sample) ? std::clamp(sample, -16.0f, 16.0f) : 0.0f;
}

void put_integer(unsigned char* output, uint32_t value, size_t bytes) {
    for (size_t i = 0; i < bytes; ++i) {
        output[i] = static_cast<unsigned char>(value >> (8 * i));
    }
}

double uniform(uint32_t& state) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    return state / 4294967296.0;
}
} // namespace

struct TapeCutPlan {
    size_t track_count = 0;
    std::vector<Voice> voices;
};

TapeCutPlan* tapecut_plan_create(const TapeCutClip* clips, size_t clip_count,
                                const float* tracks, size_t track_count, float master_gain) {
    if ((clip_count && !clips) || (track_count && !tracks) || !valid_gain(master_gain)
        || clip_count > 4096 || track_count > 128) return nullptr;
    try {
        auto plan = std::make_unique<TapeCutPlan>();
        plan->track_count = track_count;
        plan->voices.reserve(clip_count);
        for (size_t i = 0; i < clip_count; ++i) {
            const auto& clip = clips[i];
            if (clip.track >= track_count || !valid_gain(tracks[clip.track])
                || !valid_gain(clip.gain) || !valid_extent(clip.timeline_start, clip.frames)
                || !valid_extent(clip.source_start, clip.frames)
                || clip.fade_in < 0 || clip.fade_in > clip.frames
                || clip.fade_out < 0 || clip.fade_out > clip.frames) return nullptr;
            const float gain = clip.gain * tracks[clip.track] * master_gain;
            if (gain > 0) plan->voices.push_back({clip, gain});
        }
        for (auto& voice : plan->voices) {
            for (const auto& other : plan->voices) {
                voice.joined_in |= abut(other.clip, voice.clip);
                voice.joined_out |= abut(voice.clip, other.clip);
                if (voice.joined_in && voice.joined_out) break;
            }
        }
        return plan.release();
    } catch (...) {
        return nullptr;
    }
}

void tapecut_plan_destroy(TapeCutPlan* plan) {
    delete plan;
}

static int mix_block(const TapeCutPlan* plan, TapeCutRead read, void* context,
                     int64_t window_start, int64_t window_end, int64_t block_start,
                     size_t frames, float* output, float* track_mix) {
    if (!plan || !read || !output || window_start < 0 || window_end < window_start
        || block_start < window_start || block_start > window_end
        || frames > TAPECUT_BLOCK_FRAMES || frames > static_cast<uint64_t>(window_end - block_start)) {
        return 0;
    }
    const size_t block_samples = frames * TAPECUT_CHANNELS;
    std::fill_n(output, block_samples, 0.0f);
    if (track_mix) std::fill_n(track_mix, block_samples * plan->track_count, 0.0f);
    std::array<float, TAPECUT_BLOCK_FRAMES * TAPECUT_CHANNELS> source;
    const int64_t block_end = block_start + static_cast<int64_t>(frames);

    for (const auto& voice : plan->voices) {
        const auto& clip = voice.clip;
        const int64_t begin = std::max(block_start, clip.timeline_start);
        const int64_t finish = std::min(block_end, clip.timeline_start + clip.frames);
        if (begin >= finish) continue;
        const size_t length = static_cast<size_t>(finish - begin);
        if (!read(context, clip.source, clip.source_start + (begin - clip.timeline_start),
                  length, source.data())) {
            std::fill_n(output, frames * TAPECUT_CHANNELS, 0.0f);
            return 0;
        }
        for (int64_t frame = begin; frame < finish; ++frame) {
            const float gain = static_cast<float>(gain_at(voice, frame, window_start, window_end));
            const size_t to = static_cast<size_t>(frame - block_start) * TAPECUT_CHANNELS;
            const size_t from = static_cast<size_t>(frame - begin) * TAPECUT_CHANNELS;
            const float left = finite_sample(source[from]) * gain;
            const float right = finite_sample(source[from + 1]) * gain;
            output[to] += left;
            output[to + 1] += right;
            if (track_mix) {
                const size_t track_at = clip.track * block_samples + to;
                track_mix[track_at] += left;
                track_mix[track_at + 1] += right;
            }
        }
    }
    return 1;
}

int tapecut_mix(const TapeCutPlan* plan, TapeCutRead read, void* context,
                int64_t window_start, int64_t window_end, int64_t block_start,
                size_t frames, float* output) {
    return mix_block(plan, read, context, window_start, window_end, block_start, frames, output, nullptr);
}

int tapecut_mix_with_meters(const TapeCutPlan* plan, TapeCutRead read, void* context,
                            int64_t window_start, int64_t window_end, int64_t block_start,
                            size_t frames, float* output, float* peaks,
                            size_t track_count, float* scratch) {
    if (!plan || track_count != plan->track_count || (track_count && (!peaks || !scratch))) return 0;
    if (track_count) std::fill_n(peaks, track_count * TAPECUT_CHANNELS, 0.0f);
    if (!mix_block(plan, read, context, window_start, window_end, block_start, frames, output, scratch)) return 0;
    for (size_t track = 0; track < track_count; ++track) {
        const float* const samples = scratch + track * frames * TAPECUT_CHANNELS;
        for (size_t frame = 0; frame < frames; ++frame) {
            const size_t position = frame * TAPECUT_CHANNELS;
            for (size_t channel = 0; channel < TAPECUT_CHANNELS; ++channel) {
                float& peak = peaks[track * TAPECUT_CHANNELS + channel];
                peak = std::max(peak, std::abs(samples[position + channel]));
            }
        }
    }
    return 1;
}


int tapecut_write_wav_checkpointed(const TapeCutPlan* plan, TapeCutRead read, void* context,
                      int64_t start, int64_t end, int normalize, double ceiling_db, const char* path,
                      const char* checkpoint, const char* key, TapeCutProgress progress, void* progress_context, double* applied_gain) {
    constexpr size_t bytes_per_frame = TAPECUT_CHANNELS * 2;
    constexpr uint32_t max_frames = (UINT32_MAX - 36) / bytes_per_frame;
    if (!path || !applied_gain || start < 0 || end <= start || end - start > max_frames
        || !std::isfinite(ceiling_db) || ceiling_db < -60 || ceiling_db > 0) return 0;
    const double wav_peak = std::pow(10.0, ceiling_db / 20.0);
    std::array<float, TAPECUT_BLOCK_FRAMES * TAPECUT_CHANNELS> mix;
    const int64_t length = end - start;
    constexpr int64_t interval = TAPECUT_SAMPLE_RATE * 2;
    tapecut::WavCheckpoint state{};
    if (checkpoint) {
        if (!key || std::strlen(key) != 64) return 0;
        if (!tapecut::load_checkpoint(checkpoint, key, state) || state.measured > length ||
            (state.phase == 2 && state.measured != length)) state = {};
        std::memcpy(state.key, key, 65);
    }
    float peak = state.peak;
    int64_t last_checkpoint = state.measured;
    for (int64_t frame = start + state.measured; frame < end;) {
        if (progress && !progress(progress_context, 1, frame - start, end - start)) return 0;
        const auto count = static_cast<size_t>(std::min<int64_t>(TAPECUT_BLOCK_FRAMES, end - frame));
        if (!tapecut_mix(plan, read, context, start, end, frame, count, mix.data())) return 0;
        for (size_t i = 0; i < count * TAPECUT_CHANNELS; ++i) peak = std::max(peak, std::abs(mix[i]));
        frame += count;
        if (checkpoint && frame - start - last_checkpoint >= interval) {
            state.measured = frame - start;
            state.peak = peak;
            if (!tapecut::save_checkpoint(checkpoint, state)) return 0;
            last_checkpoint = state.measured;
        }
    }
    state.phase = 2;
    state.measured = length;
    state.peak = peak;
    const double gain = peak > 0 && (normalize || peak > wav_peak) ? wav_peak / peak : 1;
    unsigned char header[44] = {
        'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'A', 'V', 'E', 'f', 'm', 't', ' ',
        16, 0, 0, 0, 1, 0, TAPECUT_CHANNELS, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        bytes_per_frame, 0, 16, 0, 'd', 'a', 't', 'a', 0, 0, 0, 0
    };
    const auto data_bytes = static_cast<uint32_t>(end - start) * bytes_per_frame;
    put_integer(header + 4, data_bytes + 36, 4);
    put_integer(header + 24, TAPECUT_SAMPLE_RATE, 4);
    put_integer(header + 28, TAPECUT_SAMPLE_RATE * bytes_per_frame, 4);
    put_integer(header + 40, data_bytes, 4);
    FILE* output = state.written ? std::fopen(path, "r+b") : nullptr;
    bool resumed = output && tapecut::resume_pcm(output, state, header);
    if (!resumed) {
        if (output) std::fclose(output);
        output = std::fopen(path, "wb");
        state.written = 0;
        state.random = 0x6d2b79f5;
        state.pcm_hash = tapecut::hash_seed;
    }
    if (!output) return 0;
    bool okay = resumed || std::fwrite(header, 1, sizeof header, output) == sizeof header;
    if (okay && checkpoint) okay = tapecut::save_checkpoint(checkpoint, state, output);
    uint32_t random = state.random;
    last_checkpoint = state.written;
    std::array<unsigned char, TAPECUT_BLOCK_FRAMES * bytes_per_frame> pcm;
    for (int64_t frame = start + state.written; okay && frame < end;) {
        if (progress && !progress(progress_context, 2, frame - start, end - start)) {
            okay = false;
            break;
        }
        const auto count = static_cast<size_t>(std::min<int64_t>(TAPECUT_BLOCK_FRAMES, end - frame));
        okay = tapecut_mix(plan, read, context, start, end, frame, count, mix.data());
        if (!okay) break;
        for (size_t i = 0; i < count * TAPECUT_CHANNELS; ++i) {
            const double first = uniform(random);
            const double second = uniform(random);
            const double dither = peak == 0 ? 0 : first - second;
            const auto sample = static_cast<int16_t>(std::clamp(std::lround(mix[i] * gain * 32767 + dither), -32767L, 32767L));
            put_integer(pcm.data() + i * 2, static_cast<uint16_t>(sample), 2);
        }
        okay = std::fwrite(pcm.data(), bytes_per_frame, count, output) == count;
        frame += count;
        if (okay && checkpoint) {
            state.pcm_hash = tapecut::hash_bytes(state.pcm_hash, pcm.data(), count * bytes_per_frame);
            if (frame - start - last_checkpoint >= interval) {
                state.written = frame - start;
                state.random = random;
                okay = tapecut::save_checkpoint(checkpoint, state, output);
                last_checkpoint = state.written;
            }
        }
    }
    if (okay && checkpoint) okay = std::fflush(output) == 0 && fsync(fileno(output)) == 0;
    if (std::fclose(output) != 0) okay = false;
    if (!okay) {
        // Checkpointed callers decide whether to resume or discard their private staging file.
        if (!checkpoint) std::remove(path);
        return 0;
    }
    *applied_gain = gain;
    return 1;
}

int tapecut_write_wav(const TapeCutPlan* plan, TapeCutRead read, void* context,
                      int64_t start, int64_t end, int normalize, double ceiling_db, const char* path,
                      TapeCutProgress progress, void* progress_context, double* applied_gain) {
    return tapecut_write_wav_checkpointed(plan, read, context, start, end, normalize, ceiling_db, path,
        nullptr, nullptr, progress, progress_context, applied_gain);
}

int64_t tapecut_checkpoint_frames(const char* checkpoint, const char* key) {
    tapecut::WavCheckpoint state{};
    return tapecut::load_checkpoint(checkpoint, key, state) && state.phase == 2 ? state.written : -1;
}
