#include "encoder.h"
#include "lame.h"
#include <algorithm>
#include <array>
#include <cstdio>
#include <cstring>
#include <memory>
#include <unistd.h>

namespace {
using File = std::unique_ptr<FILE, decltype(&std::fclose)>;

File openCopy(int fd, const char* mode) {
    int copy = dup(fd);
    FILE* file = copy < 0 ? nullptr : fdopen(copy, mode);
    if (!file && copy >= 0) close(copy);
    return File(file, &std::fclose);
}

uint32_t u32(const unsigned char* p) {
    return uint32_t(p[0]) | (uint32_t(p[1]) << 8) | (uint32_t(p[2]) << 16) | (uint32_t(p[3]) << 24);
}

int64_t seekPcm(FILE* input) {
    unsigned char header[16];
    if (fseek(input, 0, SEEK_SET) || fread(header, 1, 12, input) != 12 ||
        memcmp(header, "RIFF", 4) || memcmp(header + 8, "WAVE", 4)) return -1;
    bool matched = false;
    for (int chunk = 0; chunk < 256; ++chunk) {
        if (fread(header, 1, 8, input) != 8) return -1;
        uint32_t size = u32(header + 4);
        if (memcmp(header, "fmt ", 4) == 0) {
            if (size < 16 || fread(header, 1, 16, input) != 16) return -1;
            matched = u32(header) == 0x00020001 && u32(header + 4) == 48000 &&
                      u32(header + 12) == 0x00100004;
            size -= 16;
        } else if (memcmp(header, "data", 4) == 0) {
            return matched && size % 4 == 0 ? int64_t(size / 4) : -1;
        }
        if (fseeko(input, off_t(size) + (size & 1), SEEK_CUR)) return -1;
    }
    return -1;
}

bool writeBytes(FILE* output, const unsigned char* bytes, int count) {
    return count >= 0 && fwrite(bytes, 1, size_t(count), output) == size_t(count);
}
}

int tapecut_encode_mp3(int wavFd, int mp3Fd, int kbps, TapeCutEncodeProgress progress, void* context) {
    if (kbps != 128 && kbps != 192 && kbps != 256 && kbps != 320) return -1;
    auto input = openCopy(wavFd, "rb");
    auto output = openCopy(mp3Fd, "wb");
    if (!input || !output) return -1;
    int64_t frames = seekPcm(input.get());
    if (frames <= 0 || frames > 48000LL * 60 * 120) return -1;
    std::unique_ptr<lame_global_flags, decltype(&lame_close)> encoder(lame_init(), &lame_close);
    auto* state = encoder.get();
    if (!state || lame_set_in_samplerate(state, 48000) || lame_set_out_samplerate(state, 48000) ||
        lame_set_num_channels(state, 2) || lame_set_num_samples(state, static_cast<unsigned long>(frames)) ||
        lame_set_VBR(state, vbr_off) || lame_set_brate(state, kbps) || lame_set_quality(state, 2) ||
        lame_set_bWriteVbrTag(state, 1) || lame_init_params(state) < 0) return -1;
    std::array<short, 4096 * 2> samples{};
    std::array<unsigned char, 16384> encoded{};
    for (int64_t done = 0; done < frames;) {
        if (progress && !progress(context, done, frames)) return 0;
        int count = static_cast<int>(std::min<int64_t>(4096, frames - done));
        if (fread(samples.data(), 4, count, input.get()) != size_t(count)) return -1;
        int bytes = lame_encode_buffer_interleaved(state, samples.data(), count, encoded.data(), encoded.size());
        if (!writeBytes(output.get(), encoded.data(), bytes)) return -1;
        done += count;
    }
    if (!writeBytes(output.get(), encoded.data(), lame_encode_flush(state, encoded.data(), encoded.size()))) return -1;
    // The reserved first frame carries the exact encoder delay and end padding.
    size_t tagBytes = lame_get_lametag_frame(state, encoded.data(), encoded.size());
    if (!tagBytes || tagBytes > encoded.size() || fseek(output.get(), 0, SEEK_SET) ||
        fwrite(encoded.data(), 1, tagBytes, output.get()) != tagBytes || fflush(output.get()) || fsync(mp3Fd)) return -1;
    return !progress || progress(context, frames, frames) ? 1 : 0;
}
