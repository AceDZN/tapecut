#include "mp3_source.h"
#include "tapecut_renderer.h"

#include <algorithm>
#include <array>
#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <random>
#include <string>
#include <vector>

using tapecut::android_audio::Mp3Source;
using Clock = std::chrono::steady_clock;

namespace {
double elapsed(Clock::time_point start) {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

void compare(const std::string& mp3, const std::string& decoded, const std::string& pcm) {
    auto reader = Mp3Source::open(mp3);
    auto second = Mp3Source::open(mp3);
    assert(reader && second);
    const auto frames = tapecut_prepare_pcm_file(decoded.c_str(), pcm.c_str(), reader->sample_rate(),
                                                 reader->channels(), nullptr, 0);
    assert(frames > 0 && frames == reader->frame_count());
    std::vector<float> reference(frames * 2);
    std::ifstream input(pcm, std::ios::binary);
    const auto bytes = static_cast<std::streamsize>(reference.size() * sizeof(float));
    assert(input.read(reinterpret_cast<char*>(reference.data()), bytes));
    std::vector<float> native_reference(reader->native_frame_count() * reader->channels());
    std::ifstream native_input(decoded, std::ios::binary);
    const auto native_bytes = static_cast<std::streamsize>(native_reference.size() * sizeof(float));
    assert(native_input.read(reinterpret_cast<char*>(native_reference.data()), native_bytes));
    assert(native_input.peek() == std::char_traits<char>::eof());
    std::mt19937 random(314159);
    std::array<float, 8192 * 2> output;
    double max_error = 0;
    double sum_squared = 0;
    size_t samples = 0;
    for (int i = 0; i < 100; ++i) {
        const auto count = i % 2 == 0 ? 8192 : 763;
        const int64_t first = i == 0 ? 0 : i == 1 ? frames - count
            : static_cast<int64_t>(random()) % (frames - count);
        assert((i % 2 ? reader : second)->read(first, count, output.data()));
        for (int j = 0; j < count * 2; ++j) {
            const auto error = double(output[j]) - reference[2 * first + j];
            max_error = std::max(max_error, std::abs(error));
            sum_squared += error * error;
        }
        samples += count * 2;
        const auto native_start = i == 1 ? reader->native_frame_count() - count
            : std::min(reader->native_frame_count() - count, first * reader->sample_rate() / 48000);
        assert(second->read_native(native_start, count, output.data()));
        for (int frame = 0; frame < count; ++frame) {
            for (int channel = 0; channel < 2; ++channel) {
                const auto at = (native_start + frame) * reader->channels() + channel % reader->channels();
                assert(std::abs(output[frame * 2 + channel] - native_reference[at]) < 0.003f);
            }
        }

    }
    const double rms = std::sqrt(sum_squared / samples);
    std::printf("%s: %lld frames, 100 reads, max=%.7f rms=%.7f\n",
                mp3.c_str(), static_cast<long long>(frames), max_error, rms);
    assert(rms < 0.0001 && max_error < 0.003);
    assert(!reader->read(-1, 1, output.data()));
    assert(!reader->read(frames, 1, output.data()));
    assert(reader->read(frames, 0, nullptr));
}

double tone_power(const std::array<float, 8192 * 2>& audio, int frequency) {
    constexpr double turns_to_radians = 6.283185307179586;
    double real = 0;
    double imaginary = 0;
    for (size_t frame = 0; frame < audio.size() / 2; ++frame) {
        const double angle = turns_to_radians * frequency * frame / 48000;
        real += audio[frame * 2] * std::cos(angle);
        imaginary += audio[frame * 2] * std::sin(angle);
    }
    return real * real + imaginary * imaginary;
}

void long_file(const char* path) {
    auto start = Clock::now();
    auto reader = Mp3Source::open(path);
    const double index_ms = elapsed(start);
    assert(reader && reader->frame_count() == int64_t(48000) * 3600);
    start = Clock::now();
    auto second = Mp3Source::open(path);
    const double cached_ms = elapsed(start);
    assert(second);
    std::array<float, 8192 * 2> read;
    start = Clock::now();
    assert(reader->read(reader->frame_count() - 8192, 8192, read.data()));
    const double tail_ms = elapsed(start);
    const double tail_tone = tone_power(read, 739);
    assert(tail_tone > 1000 * tone_power(read, 192));
    assert(second->read(48000 * 1759 + 59, 8192, read.data()));
    assert(tone_power(read, 739) < tail_tone / 1000);
    std::printf("%s: cold open %.2f ms, cached open %.3f ms, tail %.2f ms\n",
                path, index_ms, cached_ms, tail_ms);
}
} // namespace

int main(int argc, char** argv) {
    if (argc == 2) {
        long_file(argv[1]);
        return 0;
    }
    assert(argc == 4);
    compare(argv[1], argv[2], argv[3]);
}
