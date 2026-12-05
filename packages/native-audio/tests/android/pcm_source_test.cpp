#include "pcm_source.h"

#include <algorithm>
#include <array>
#include <cassert>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <vector>

using tapecut::android_audio::Encoding;
using tapecut::android_audio::Layout;
using tapecut::android_audio::PcmFile;
using tapecut::android_audio::PcmPages;
using tapecut::android_audio::page_frames;
using tapecut::android_audio::page_limit;
using tapecut::android_audio::pcm_page_frames;

namespace {
void write_sample(std::ofstream& file, int64_t offset, uint32_t bits, size_t bytes) {
    file.seekp(offset);
    for (size_t i = 0; i < bytes; ++i) file.put(static_cast<char>((bits >> (i * 8)) & 255));
}

void crossing_pages(const std::filesystem::path& path) {
    constexpr int64_t header = 64;
    constexpr int64_t frames = (page_limit + 2) * page_frames;
    {
        std::ofstream wav(path, std::ios::binary);
        write_sample(wav, header + frames * 4 - 1, 0, 1);
        for (int64_t page = 1; page <= int64_t(page_limit + 1); ++page) {
            const int64_t cursor = header + page * page_frames * 4;
            write_sample(wav, cursor - 4, static_cast<uint16_t>(8192), 2);
            write_sample(wav, cursor - 2, static_cast<uint16_t>(-8192), 2);
            write_sample(wav, cursor, static_cast<uint16_t>(16384), 2);
            write_sample(wav, cursor + 2, static_cast<uint16_t>(-16384), 2);
        }
    }
    std::vector<PcmFile> files;
    files.emplace_back();
    assert(files.back().open(path.string().c_str(), {frames, header, 2, int64_t(Encoding::signed16)}));
    PcmPages pages;
    std::array<float, 8> samples {};
    const std::array<float, 8> expected {0, 0, 0.25f, -0.25f, 0.5f, -0.5f, 0, 0};
    for (int64_t page = 1; page <= int64_t(page_limit + 1); ++page) {
        assert(pages.read(files, 0, page * page_frames - 2, 4, samples.data()));
        assert(samples == expected);
    }
    assert(pages.read(files, 0, page_frames - 2, 4, samples.data()));
    assert(samples == expected); // Repeat after the first page has been replaced by the LRU.
    assert(!pages.read(files, 0, frames - 1, 4, samples.data()));
    assert(!pages.read(files, 1, 0, 4, samples.data()));
    PcmFile malformed;
    assert(!malformed.open(path.string().c_str(), {frames + 1, header, 2, int64_t(Encoding::signed16)}));
}

void formats(const std::filesystem::path& path) {
    struct Case {
        Encoding encoding;
        size_t sample_bytes;
        uint32_t negative_half;
        uint32_t quarter;
    };
    const std::array<Case, 4> cases {{
        {Encoding::signed16, 2, 0xc000, 0x2000},
        {Encoding::signed24, 3, 0xc00000, 0x200000},
        {Encoding::signed32, 4, 0xc0000000, 0x20000000},
        {Encoding::float32, 4, 0xbf000000, 0x3e800000},
    }};
    for (const auto& format : cases) {
        {
            std::ofstream wav(path, std::ios::binary);
            write_sample(wav, 0, format.negative_half, format.sample_bytes);
            write_sample(wav, format.sample_bytes, format.quarter, format.sample_bytes);
        }
        PcmFile file;
        assert(file.open(path.string().c_str(), {2, 0, 1, int64_t(format.encoding)}));
        std::array<float, 4> values {};
        std::vector<unsigned char> scratch;
        assert(file.read(0, 2, values.data(), scratch));
        const std::array<float, 4> expected {-0.5f, -0.5f, 0.25f, 0.25f};
        assert(values == expected);
    }
}

void simultaneous_windows() {
    PcmPages pages;
    int reads = 0;
    auto fetch = [](void* context, uint32_t, int64_t first, size_t count, float* output, std::vector<unsigned char>&) {
        ++*static_cast<int*>(context);
        assert(count == pcm_page_frames);
        std::fill_n(output, count * 2, static_cast<float>(first / pcm_page_frames));
        return true;
    };
    constexpr int voices = 32;
    std::array<float, 2 * 128> output{};
    for (int offset = 0; offset < pcm_page_frames; offset += 128) {
        for (int voice = 0; voice < voices; ++voice) {
            assert(pages.read(0, voices * pcm_page_frames, voice * pcm_page_frames + offset, 128,
                              output.data(), fetch, nullptr, &reads, pcm_page_frames));
            assert(output.front() == voice && output.back() == voice);
        }
    }
    assert(reads == voices);
}
} // namespace

int main() {
    const auto seed = std::chrono::steady_clock::now().time_since_epoch().count();
    const auto path = std::filesystem::temp_directory_path() / ("tapecut-pcm-pages-" + std::to_string(seed));
    crossing_pages(path);
    formats(path);
    simultaneous_windows();
    std::filesystem::remove(path);
    std::puts("PCM paging fixtures passed, including exact page-boundary reads, eviction, and four WAV sample encodings.");
}
