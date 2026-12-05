#include "tapecut_renderer.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <limits>
#include <memory>
#include <vector>

namespace {
constexpr int taps = 96;
constexpr int phases = 1024;
constexpr double pi = 3.14159265358979323846;

using File = std::unique_ptr<FILE, decltype(&std::fclose)>;

std::vector<float> filter(double ratio) {
    std::vector<float> weights(taps * phases);
    const double cutoff = std::min(ratio, 1.0) * 0.94;
    for (int phase = 0; phase < phases; ++phase) {
        const double fractional = static_cast<double>(phase) / phases;
        float* const row = weights.data() + phase * taps;
        double sum = 0;
        for (int tap = 0; tap < taps; ++tap) {
            const double distance = tap - taps / 2 + 1 - fractional;
            const double scaled = distance * cutoff;
            const double angle = distance * 2 * pi / taps;
            const double window = 0.42 + 0.5 * std::cos(angle) + 0.08 * std::cos(2 * angle);
            const double sinc = std::abs(scaled) < 1e-9 ? 1 : std::sin(pi * scaled) / (pi * scaled);
            row[tap] = static_cast<float>(cutoff * sinc * window);
            sum += row[tap];
        }
        for (int tap = 0; tap < taps; ++tap) row[tap] = static_cast<float>(row[tap] / sum);
    }
    return weights;
}

float clean(float sample) {
    return std::isfinite(sample) ? std::clamp(sample, -16.0f, 16.0f) : 0.0f;
}

int64_t convert(FILE* input, FILE* output, int source_rate, int channels,
                int64_t source_frames, int64_t out_frames, float* peaks, size_t peak_count,
                TapeCutProgress progress, void* progress_context) {
    const bool resample = source_rate != TAPECUT_SAMPLE_RATE;
    const auto weights = resample ? filter(static_cast<double>(TAPECUT_SAMPLE_RATE) / source_rate)
                                  : std::vector<float>{};
    const int padding = resample ? taps / 2 : 0;
    const size_t read_capacity = static_cast<size_t>(
        (int64_t(TAPECUT_BLOCK_FRAMES) * source_rate) / TAPECUT_SAMPLE_RATE + 2 * padding + 3);
    std::vector<float> samples(read_capacity * channels);
    std::array<float, TAPECUT_BLOCK_FRAMES * TAPECUT_CHANNELS> stereo;
    constexpr int64_t progress_interval = TAPECUT_BLOCK_FRAMES * 32;
    for (int64_t block = 0; block < out_frames;) {
        if (progress && block % progress_interval == 0
            && !progress(progress_context, 1, block, out_frames)) return 0;
        const int count = static_cast<int>(std::min<int64_t>(TAPECUT_BLOCK_FRAMES, out_frames - block));
        const int64_t first = std::max<int64_t>(0, block * source_rate / TAPECUT_SAMPLE_RATE - padding);
        const int64_t last = std::min(source_frames, (block + count - 1) * source_rate
                                                        / TAPECUT_SAMPLE_RATE + padding + 1);
        const auto read = static_cast<size_t>(last - first) * channels;
        if (fseeko(input, first * channels * sizeof(float), SEEK_SET) != 0
            || std::fread(samples.data(), sizeof(float), read, input) != read) return 0;
        std::transform(samples.begin(), samples.begin() + read, samples.begin(), clean);

        for (int i = 0; i < count; ++i) {
            const int64_t numerator = (block + i) * source_rate;
            const int64_t base = std::min(source_frames - 1, numerator / TAPECUT_SAMPLE_RATE);
            std::array<float, TAPECUT_CHANNELS> frame = {};
            if (resample) {
                const int phase = static_cast<int>((numerator % TAPECUT_SAMPLE_RATE) * phases / TAPECUT_SAMPLE_RATE);
                const float* const row = weights.data() + phase * taps;
                double left = 0;
                double right = 0;
                const int64_t first_tap = base - padding + 1;
                if (first_tap >= 0 && first_tap + taps <= source_frames) {
                    const float* sample = samples.data() + (first_tap - first) * channels;
                    if (channels == 2) {
                        for (int tap = 0; tap < taps; ++tap) {
                            left += sample[tap * 2] * row[tap];
                            right += sample[tap * 2 + 1] * row[tap];
                        }
                    } else {
                        for (int tap = 0; tap < taps; ++tap) left += sample[tap] * row[tap];
                    }
                } else {
                    // Repeat the edge sample instead of adding boundary silence.
                    for (int tap = 0; tap < taps; ++tap) {
                        const int64_t at = std::clamp(first_tap + tap, int64_t(0), source_frames - 1);
                        const size_t offset = static_cast<size_t>(at - first) * channels;
                        left += samples[offset] * row[tap];
                        if (channels == 2) right += samples[offset + 1] * row[tap];
                    }
                }
                frame[0] = static_cast<float>(left);
                frame[1] = channels == 2 ? static_cast<float>(right) : frame[0];
            } else {
                const size_t offset = static_cast<size_t>(base - first) * channels;
                frame[0] = samples[offset];
                frame[1] = channels == 2 ? samples[offset + 1] : frame[0];
            }
            const size_t out_at = static_cast<size_t>(i) * TAPECUT_CHANNELS;
            stereo[out_at] = frame[0];
            stereo[out_at + 1] = frame[1];
            if (peak_count) {
                const size_t bin = static_cast<size_t>((block + i) * peak_count / out_frames);
                peaks[bin] = std::max(peaks[bin], std::max(std::abs(frame[0]), std::abs(frame[1])));
            }
        }
        if (std::fwrite(stereo.data(), sizeof(float) * TAPECUT_CHANNELS, count, output)
            != static_cast<size_t>(count)) return 0;
        block += count;
    }
    return out_frames;
}
} // namespace

int64_t tapecut_prepare_pcm_file_interruptible(const char* input_path, const char* output_path,
                                               int source_rate, int source_channels,
                                               float* peaks, size_t peak_count,
                                               TapeCutProgress progress, void* progress_context) {
    if (!input_path || !output_path || source_rate < 8000 || source_rate > 384000
        || source_channels < 1 || source_channels > 2 || peak_count > 4096
        || (peak_count && !peaks)) return 0;

    File input(std::fopen(input_path, "rb"), std::fclose);
    if (!input || fseeko(input.get(), 0, SEEK_END) != 0) return 0;
    const auto bytes = ftello(input.get());
    const int bytes_per_frame = source_channels * sizeof(float);
    if (bytes <= 0 || bytes % bytes_per_frame) return 0;
    const int64_t source_frames = bytes / bytes_per_frame;
    if (source_frames > int64_t(source_rate) * 3600 * 24) return 0;
    const int64_t out_frames = (source_frames * TAPECUT_SAMPLE_RATE + source_rate / 2) / source_rate;
    if (out_frames == 0) return 0;
    FILE* output = std::fopen(output_path, "wb");
    if (!output) return 0;
    int64_t frames = 0;
    try {
        if (peak_count) std::fill_n(peaks, peak_count, 0.0f);
        frames = convert(input.get(), output, source_rate, source_channels,
                         source_frames, out_frames, peaks, peak_count, progress, progress_context);
    } catch (...) {
        frames = 0;
    }
    if (std::fclose(output) != 0) frames = 0;
    if (frames == 0) std::remove(output_path);
    return frames;
}


int64_t tapecut_prepare_pcm_file(const char* input_path, const char* output_path,
                                 int source_rate, int source_channels,
                                 float* peaks, size_t peak_count) {
    return tapecut_prepare_pcm_file_interruptible(input_path, output_path, source_rate, source_channels,
                                                  peaks, peak_count, nullptr, nullptr);
}
