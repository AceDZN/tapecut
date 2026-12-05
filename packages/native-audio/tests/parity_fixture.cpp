#include "tapecut_renderer.h"

#include <array>
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

namespace {
constexpr size_t source_frames = 48000;

void little_endian(FILE* output, uint32_t value, size_t count) {
    for (size_t byte = 0; byte < count; ++byte) std::fputc((value >> (8 * byte)) & 255, output);
}

int read(void* context, uint32_t source, int64_t start, size_t count, float* output) {
    if (source != 0 || start < 0 || start > int64_t(source_frames) || count > source_frames - start) return 0;
    const auto& pcm = *static_cast<const std::vector<float>*>(context);
    for (size_t i = 0; i < count * 2; ++i) output[i] = pcm[start * 2 + i];
    return 1;
}
} // namespace

int main(int argc, char** argv) {
    if (argc != 2) {
        std::fputs("Usage: tapecut-parity-fixture OUTPUT_DIRECTORY\n", stderr);
        return 1;
    }
    const std::filesystem::path directory(argv[1]);
    std::vector<float> stereo(source_frames * 2);

    // PCM16 values use only integer arithmetic and have exact float representations.
    FILE* input = std::fopen((directory / "parity-source.wav").string().c_str(), "wb");
    if (!input) return 1;
    std::fputs("RIFF", input);
    little_endian(input, 36 + source_frames * 4, 4);
    std::fputs("WAVEfmt ", input);
    little_endian(input, 16, 4);
    little_endian(input, 1, 2);
    little_endian(input, 2, 2);
    little_endian(input, 48000, 4);
    little_endian(input, 48000 * 4, 4);
    little_endian(input, 4, 2);
    little_endian(input, 16, 2);
    std::fputs("data", input);
    little_endian(input, source_frames * 4, 4);
    for (size_t frame = 0; frame < source_frames; ++frame) {
        const int32_t left = static_cast<int32_t>(frame * 227 % 24000) - 12000;
        const int32_t right = static_cast<int32_t>(frame * 631 % 16000) - 8000;
        stereo[frame * 2] = static_cast<float>(left) / 32768;
        stereo[frame * 2 + 1] = static_cast<float>(right) / 32768;
        little_endian(input, static_cast<uint16_t>(left), 2);
        little_endian(input, static_cast<uint16_t>(right), 2);
    }
    if (std::fclose(input) != 0) return 1;

    const std::array<TapeCutClip, 3> clips = {{
        {0, 0, 0, 320, 35000, 220, 300, 0.6f},
        {0, 1, 1500, 187, 34000, 170, 430, 0.8f},
        {0, 2, 0, 505, 25000, 0, 0, 1},
    }};
    const std::array<float, 3> tracks = {0.75f, 0.625f, 0};
    auto* plan = tapecut_plan_create(clips.data(), clips.size(), tracks.data(), tracks.size(), 0.8f);
    if (!plan) return 1;
    double gain;
    const auto path = (directory / "parity-reference.wav").string();
    const int ok = tapecut_write_wav(plan, read, &stereo, 777, 20321, true, -1,
                                      path.c_str(), nullptr, nullptr, &gain);
    tapecut_plan_destroy(plan);
    return ok ? 0 : 1;
}
