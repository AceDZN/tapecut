#include "pcm_source.h"

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>

namespace tapecut::android_audio {
namespace {
constexpr size_t stereo_channels = 2;

size_t sample_bytes(int64_t encoding) {
    switch (static_cast<Encoding>(encoding)) {
        case Encoding::signed16: return 2;
        case Encoding::signed24: return 3;
        case Encoding::signed32:
        case Encoding::float32: return 4;
        case Encoding::mp3: return 0;
    }
    return 0;
}

uint32_t little_endian(const unsigned char* sample, size_t size) {
    uint32_t value = 0;
    for (size_t i = 0; i < size; ++i) value |= uint32_t(sample[i]) << (i * 8);
    return value;
}

float clean(float sample) {
    return std::isfinite(sample) ? std::clamp(sample, -16.0f, 16.0f) : 0.0f;
}

float normalize(const unsigned char* sample, size_t size, Encoding encoding) {
    const uint32_t bits = little_endian(sample, size);
    if (encoding == Encoding::float32) {
        float value;
        std::memcpy(&value, &bits, sizeof value);
        return clean(value);
    }
    const int bits_per_sample = static_cast<int>(size) * 8;
    const int64_t top_bit = int64_t(1) << (bits_per_sample - 1);
    const int64_t signed_value = bits < top_bit ? bits : int64_t(bits) - 2 * top_bit;
    return static_cast<float>(signed_value) / static_cast<float>(top_bit);
}

bool read_at(int fd, void* dest, size_t count, int64_t offset) {
    auto* bytes = static_cast<unsigned char*>(dest);
    while (count > 0) {
#ifdef __ANDROID__
        const ssize_t got = pread64(fd, bytes, count, offset);
#else
        const ssize_t got = pread(fd, bytes, count, offset);
#endif
        if (got < 0 && errno == EINTR) continue;
        if (got <= 0) return false;
        bytes += got;
        offset += got;
        count -= got;
    }
    return true;
}
} // namespace

PcmFile::PcmFile(PcmFile&& other) noexcept
    : fd_(std::exchange(other.fd_, -1)), layout_(other.layout_), frame_bytes_(other.frame_bytes_) {
#ifdef __ANDROID__
    mp3_ = std::move(other.mp3_);
#endif
}

PcmFile::~PcmFile() {
    if (fd_ >= 0) close(fd_);
}

bool PcmFile::open(const char* path, Layout layout) {
    if (fd_ >= 0 || !path || layout.channels < 1 || layout.channels > 2 || layout.byte_offset < 0
        || layout.frames < 0) return false;
#ifdef __ANDROID__
    if (layout.encoding == static_cast<int64_t>(Encoding::mp3)) {
        if (mp3_ || layout.byte_offset != 0 || layout.frames == 0) return false;
        auto decoded = Mp3Source::open(path);
        if (!decoded || decoded->frame_count() != layout.frames || decoded->channels() != layout.channels) return false;
        mp3_ = std::move(decoded);
        layout_ = layout;
        return true;
    }
#endif
    const size_t bytes = sample_bytes(layout.encoding) * static_cast<size_t>(layout.channels);
    if (bytes == 0) return false;
    fd_ = ::open(path, O_RDONLY | O_CLOEXEC);
    if (fd_ < 0) return false;
#ifdef __ANDROID__
    struct stat64 info {};
    if (fstat64(fd_, &info) != 0) return false;
#else
    struct stat info {};
    if (fstat(fd_, &info) != 0) return false;
#endif
    if (!S_ISREG(info.st_mode) || info.st_size <= layout.byte_offset) return false;
    const int64_t remaining = info.st_size - layout.byte_offset;
    if (layout.frames == 0) {
        if (layout.byte_offset != 0 || layout.encoding != 0 || layout.channels != 2 || remaining % bytes) return false;
        layout.frames = remaining / bytes;
    }
    if (static_cast<uint64_t>(layout.frames) > remaining / bytes) return false;
    layout_ = layout;
    frame_bytes_ = bytes;
    return true;
}

bool PcmFile::read(int64_t start, size_t frames, float* output, std::vector<unsigned char>& scratch) const {
    if (!output || start < 0 || start > layout_.frames || frames > page_frames
        || frames > static_cast<uint64_t>(layout_.frames - start)) return false;
#ifdef __ANDROID__
    if (mp3_) return mp3_->read(start, frames, output);
#endif
    if (fd_ < 0) return false;
    const size_t bytes = frames * frame_bytes_;
    const int64_t offset = layout_.byte_offset + start * static_cast<int64_t>(frame_bytes_);
    if (layout_.encoding == static_cast<int64_t>(Encoding::float32) && layout_.channels == stereo_channels) {
        if (!read_at(fd_, output, bytes, offset)) return false;
        for (size_t i = 0; i < frames * stereo_channels; ++i) output[i] = clean(output[i]);
        return true;
    }

    try {
        if (scratch.size() < bytes) scratch.resize(bytes);
    } catch (...) {
        return false;
    }
    if (!read_at(fd_, scratch.data(), bytes, offset)) return false;
    const size_t step = frame_bytes_ / static_cast<size_t>(layout_.channels);
    const auto encoding = static_cast<Encoding>(layout_.encoding);
    for (size_t i = 0; i < frames; ++i) {
        const auto* const sample = scratch.data() + i * frame_bytes_;
        const float left = normalize(sample, step, encoding);
        output[i * stereo_channels] = left;
        output[i * stereo_channels + 1] = layout_.channels == 1 ? left : normalize(sample + step, step, encoding);
    }
    return true;
}

void PcmFile::advise(int64_t start, size_t frames) const {
#ifdef __ANDROID__
    if (fd_ < 0 || start >= layout_.frames) return;
    const auto count = std::min<int64_t>(static_cast<int64_t>(frames), layout_.frames - start);
    const auto offset = layout_.byte_offset + start * static_cast<int64_t>(frame_bytes_);
    posix_fadvise64(fd_, offset, count * static_cast<int64_t>(frame_bytes_), POSIX_FADV_WILLNEED);
#else
    (void)start;
    (void)frames;
#endif
}

PcmPages::Page* PcmPages::load(uint32_t index, int64_t source_frames, int64_t start,
                                int64_t span, ReadPage fetch, void* context) {
    Page* entry = &pages_.front();
    for (auto& page : pages_) {
        if (page.start == start && page.source == index) return &page;
        if (page.access < entry->access) entry = &page;
    }
    const auto frames = static_cast<size_t>(std::min(span, source_frames - start));
    entry->start = -1;
    try {
        entry->stereo.resize(frames * stereo_channels);
    } catch (...) {
        return nullptr;
    }
    if (!fetch(context, index, start, frames, entry->stereo.data(), scratch_)) return nullptr;
    entry->start = start;
    entry->source = index;
    entry->advised = false;
    return entry;
}

bool PcmPages::read(uint32_t index, int64_t source_frames, int64_t frame, size_t frames,
                    float* output, ReadPage fetch, AdvisePage advise, void* context, int64_t span) {
    if (span <= 0 || span > page_frames || frame < 0 || frame > source_frames
        || frames > static_cast<uint64_t>(source_frames - frame)) return false;
    while (frames > 0) {
        const int64_t start = frame / span * span;
        auto* page = load(index, source_frames, start, span, fetch, context);
        if (!page) return false;
        page->access = ++access_;
        const auto offset = static_cast<size_t>(frame - start);
        const auto count = std::min(frames, page->stereo.size() / stereo_channels - offset);
        std::copy_n(page->stereo.data() + offset * stereo_channels, count * stereo_channels, output);
        if (!page->advised && offset + count >= static_cast<size_t>(3 * span / 4)) {
            if (advise) advise(context, index, start + span, span);
            page->advised = true;
        }
        frame += count;
        output += count * stereo_channels;
        frames -= count;
    }
    return true;
}
bool PcmPages::read(const std::vector<PcmFile>& files, uint32_t index, int64_t frame,
                    size_t frames, float* output) {
    if (index >= files.size()) return false;
    auto fetch = [](void* context, uint32_t source, int64_t start, size_t count,
                    float* dest, std::vector<unsigned char>& scratch) {
        return static_cast<const PcmFile*>(context)[source].read(start, count, dest, scratch);
    };
    auto advise = [](void* context, uint32_t source, int64_t start, size_t count) {
        static_cast<const PcmFile*>(context)[source].advise(start, count);
    };
    return read(index, files[index].frames(), frame, frames, output, fetch, advise,
                const_cast<PcmFile*>(files.data()), pcm_page_frames);
}
} // namespace tapecut::android_audio
