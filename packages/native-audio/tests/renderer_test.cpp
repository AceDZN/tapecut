#include "tapecut_renderer.h"

#include <algorithm>
#include <array>
#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <limits>
#include <memory>
#include <string>
#include <vector>

namespace {
constexpr double pi = 3.14159265358979323846;
using Plan = std::unique_ptr<TapeCutPlan, decltype(&tapecut_plan_destroy)>;

struct Fixture {
    std::vector<std::array<float, 2>> constant;
    int64_t fail_after = -1;
};

int read_sources(void* context, uint32_t source, int64_t start, size_t frames, float* output) {
    auto& fixture = *static_cast<Fixture*>(context);
    if (source >= fixture.constant.size() || start < 0
        || (fixture.fail_after >= 0 && start >= fixture.fail_after)) return 0;
    const auto& signal = fixture.constant[source];
    for (size_t frame = 0; frame < frames; ++frame) {
        output[frame * 2] = signal[0];
        output[frame * 2 + 1] = signal[1];
    }
    return 1;
}

Plan build(std::vector<TapeCutClip> clips, std::vector<float> tracks = {1}, float master = 1) {
    return Plan(tapecut_plan_create(clips.data(), clips.size(), tracks.data(), tracks.size(), master),
                tapecut_plan_destroy);
}

bool approx(double a, double b, double tolerance = 1e-6) {
    return std::abs(a - b) <= tolerance;
}

std::vector<unsigned char> read_file(const std::filesystem::path& path) {
    std::ifstream in(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

unsigned int word(const std::vector<unsigned char>& bytes, size_t offset, size_t count) {
    unsigned int value = 0;
    for (size_t i = 0; i < count; ++i) value |= static_cast<unsigned int>(bytes.at(offset + i)) << (8 * i);
    return value;
}

void test_mixing() {
    Fixture fixture {{{0.25f, -0.125f}, {0.5f, 0.5f}, {std::numeric_limits<float>::quiet_NaN(), 1.0f}}};
    auto mix = build({{0, 0, 0, 200, 768, 384, 192, 0.5f},
                      {1, 1, 192, 0, 512, 0, 0, 1},
                      {2, 2, 256, 0, 256, 0, 0, 1}}, {1, 0.25f, 0}, 0.5f);
    assert(mix);
    std::array<float, TAPECUT_BLOCK_FRAMES * 2> out {};
    assert(tapecut_mix(mix.get(), read_sources, &fixture, 0, 1024, 0, 1024, out.data()));
    assert(out[0] == 0);
    assert(approx(out[192 * 2], 0.25 * 0.5 * 0.5 * std::sin(pi / 4)));
    assert(approx(out[384 * 2], 0.25 * 0.5 * 0.5 + 0.5 * 0.25 * 0.5));
    assert(approx(out[384 * 2 + 1], -0.125 * 0.5 * 0.5 + 0.5 * 0.25 * 0.5));
    assert(approx(out[672 * 2], 0.25 * 0.5 * 0.5 * std::sin(pi / 4) + 0.5 * 0.25 * 0.5 * (32.0 / 192)));
    assert(out[768 * 2] == 0);
    std::array<float, 512> partition {};
    assert(tapecut_mix(mix.get(), read_sources, &fixture, 0, 1024, 320, 256, partition.data()));
    for (size_t i = 0; i < partition.size(); ++i) assert(out[320 * 2 + i] == partition[i]);

    assert(!build({{0, 0, 0, -1, 768, 0, 0, 1}}));
    assert(!build({{0, 0, 0, 0, 768, 769, 0, 1}}));
    assert(!build({{0, 0, INT64_MAX - 1, 0, 768, 0, 0, 1}}));
    assert(!build({{0, 0, 0, 0, 768, 0, 0, std::numeric_limits<float>::quiet_NaN()}}));

    auto finite = build({{2, 0, 0, 0, 768, 0, 0, 1}});
    assert(tapecut_mix(finite.get(), read_sources, &fixture, 0, 768, 300, 1, out.data()));
    assert(out[0] == 0 && out[1] == 1.0f);
    fixture.fail_after = 200;
    assert(!tapecut_mix(mix.get(), read_sources, &fixture, 0, 1024, 0, 1024, out.data()));
    assert(std::all_of(out.begin(), out.end(), [](float value) { return value == 0; }));
}

void test_track_meters() {
    Fixture fixture {{{0.25f, -0.125f}, {-0.25f, -0.125f}, {0.5f, 0.125f}}};
    auto mixed = build({{0, 0, 0, 0, 960, 0, 0, 1}, {1, 0, 0, 0, 960, 0, 0, 1},
                        {0, 1, 0, 0, 960, 0, 0, 1}, {2, 2, 0, 0, 960, 0, 0, 1}}, {1, 0, 0.5f}, 0.8f);
    assert(mixed);
    std::array<float, 16> reference {};
    std::array<float, 16> actual {};
    std::array<float, 6> peaks {};
    std::array<float, 48> scratch {};
    assert(tapecut_mix(mixed.get(), read_sources, &fixture, 0, 960, 300, 8, reference.data()));
    assert(tapecut_mix_with_meters(mixed.get(), read_sources, &fixture, 0, 960, 300, 8, actual.data(),
                                   peaks.data(), 3, scratch.data()));
    assert(reference == actual);
    assert(approx(peaks[0], 0));
    assert(approx(peaks[1], 0.2));
    assert(approx(peaks[2], 0));
    assert(approx(peaks[3], 0));
    assert(approx(peaks[4], 0.2));
    assert(approx(peaks[5], 0.05));
    fixture.fail_after = 10;
    assert(!tapecut_mix_with_meters(mixed.get(), read_sources, &fixture, 0, 960, 300, 8, actual.data(),
                                    peaks.data(), 3, scratch.data()));
    assert(std::all_of(peaks.begin(), peaks.end(), [](float value) { return value == 0; }));
}

void test_join_and_window() {
    Fixture fixture {{{0.375f, 0.25f}}};
    auto split = build({{0, 0, 0, 256, 480, 0, 0, 1}, {0, 0, 480, 736, 480, 0, 0, 1}});
    auto whole = build({{0, 0, 0, 256, 960, 0, 0, 1}});
    std::array<float, 960 * 2> split_mix {};
    std::array<float, 960 * 2> whole_mix {};
    assert(tapecut_mix(split.get(), read_sources, &fixture, 0, 960, 0, 960, split_mix.data()));
    assert(tapecut_mix(whole.get(), read_sources, &fixture, 0, 960, 0, 960, whole_mix.data()));
    assert(split_mix == whole_mix);
    std::array<float, 512 * 2> cut {};
    assert(tapecut_mix(whole.get(), read_sources, &fixture, 224, 736, 224, 512, cut.data()));
    assert(cut[0] == 0);
    assert(approx(cut[192 * 2], 0.375));
    assert(approx(cut[511 * 2], 0.375 / 192));
}

int cancel_pass_two(void*, int pass, int64_t done, int64_t) {
    return !(pass == 2 && done > 0);
}

void test_wav(const std::filesystem::path& directory) {
    Fixture fixture {{{0.25, -0.25}}};
    auto mix = build({{0, 0, 0, 0, 2048, 0, 0, 1}});
    const auto path_a = directory / "fixture-a.wav";
    const auto path_b = directory / "fixture-b.wav";
    double gain = 0;
    assert(tapecut_write_wav(mix.get(), read_sources, &fixture, 17, 1900, true, -1, path_a.c_str(), nullptr, nullptr, &gain));
    assert(approx(gain, std::pow(10.0, -0.05) / 0.25));
    auto bytes = read_file(path_a);
    assert(bytes.size() == 44 + (1900 - 17) * 4);
    assert(word(bytes, 4, 4) == bytes.size() - 8);
    assert(word(bytes, 22, 2) == 2);
    assert(word(bytes, 24, 4) == TAPECUT_SAMPLE_RATE);
    assert(word(bytes, 34, 2) == 16);
    assert(word(bytes, 40, 4) == bytes.size() - 44);
    const int sample = static_cast<int16_t>(word(bytes, 44 + 512 * 4, 2));
    assert(std::abs(sample - 29204) <= 2);
    assert(tapecut_write_wav(mix.get(), read_sources, &fixture, 17, 1900, true, -1, path_b.c_str(), nullptr, nullptr, &gain));
    assert(bytes == read_file(path_b));
    assert(tapecut_write_wav(mix.get(), read_sources, &fixture, 17, 1900, false, -1.5, path_b.c_str(), nullptr, nullptr, &gain));
    assert(gain == 1.0);
    assert(!tapecut_write_wav(mix.get(), read_sources, &fixture, 17, 1900, false, -1, path_b.c_str(), cancel_pass_two, nullptr, &gain));
    assert(!std::filesystem::exists(path_b));

    const auto silent = build({}, {});
    assert(tapecut_write_wav(silent.get(), read_sources, &fixture, 0, 1200, true, -1, path_b.c_str(), nullptr, nullptr, &gain));
    bytes = read_file(path_b);
    assert(std::all_of(bytes.begin() + 44, bytes.end(), [](unsigned char byte) { return byte == 0; }));
}

int cancel_long_resample(void*, int, int64_t processed, int64_t) {
    return processed == 0;
}

void test_resample(const std::filesystem::path& directory) {
    const auto raw = directory / "source.f32";
    const auto converted = directory / "converted.f32";
    std::vector<float> mono(96000);
    for (int frame = 0; frame < 96000; ++frame) {
        // A 1 kHz left-band signal mixed with a tone above the new Nyquist.
        mono[frame] = static_cast<float>(0.35 * std::sin(2 * pi * 1000 * frame / 96000)
                                        + 0.25 * std::sin(2 * pi * 32000 * frame / 96000));
    }
    {
        std::ofstream out(raw, std::ios::binary);
        out.write(reinterpret_cast<const char*>(mono.data()), mono.size() * sizeof(float));
    }
    std::array<float, 48> peaks {};
    assert(tapecut_prepare_pcm_file(raw.c_str(), converted.c_str(), 96000, 1, peaks.data(), peaks.size()) == 48000);
    assert(std::filesystem::file_size(converted) == 48000 * 2 * sizeof(float));
    std::ifstream input(converted, std::ios::binary);
    for (int frame = 0; frame < 48000; ++frame) {
        std::array<float, 2> values {};
        assert(input.read(reinterpret_cast<char*>(values.data()), 2 * sizeof(float)));
        assert(values[0] == values[1]);
        if (frame >= 128 && frame < 47872) {
            assert(approx(values[0], 0.35 * std::sin(2 * pi * 1000 * frame / 48000), 0.001));
        }
    }
    assert(approx(peaks[24], 0.35, 0.001));
    assert(!tapecut_prepare_pcm_file_interruptible(raw.c_str(), converted.c_str(), 96000, 1, peaks.data(),
                                                   peaks.size(), cancel_long_resample, nullptr));
    assert(!std::filesystem::exists(converted));

    std::vector<float> stereo(400 * 2);
    std::fill(stereo.begin(), stereo.end(), 0.25f);
    stereo[1] = -0.5f;
    {
        std::ofstream out(raw, std::ios::binary);
        out.write(reinterpret_cast<const char*>(stereo.data()), stereo.size() * sizeof(float));
    }
    assert(tapecut_prepare_pcm_file(raw.c_str(), converted.c_str(), 48000, 2, peaks.data(), peaks.size()) == 400);
    assert(read_file(raw) == read_file(converted));
    assert(peaks[0] == 0.5f);
}
} // namespace

int main() {
    const auto nonce = std::chrono::steady_clock::now().time_since_epoch().count();
    const auto name = std::filesystem::temp_directory_path() / ("tapecut-engine-test-" + std::to_string(nonce));
    if (!std::filesystem::create_directory(name)) return 1;
    test_mixing();
    test_track_meters();
    test_join_and_window();
    test_wav(name);
    test_resample(name);
    std::filesystem::remove_all(name);
    std::puts("TapeCut mix, stereo track meters, frame windows, normalized/dithered WAV, cancellation, and resampling fixtures passed.");
}
