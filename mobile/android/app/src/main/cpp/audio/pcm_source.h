#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <vector>

#ifdef __ANDROID__
#include "mp3_source.h"
#endif

namespace tapecut::android_audio {
enum class Encoding : int64_t {
    float32 = 0,
    signed16 = 1,
    signed24 = 2,
    signed32 = 3,
    mp3 = 5,
};

struct Layout {
    int64_t frames = 0; // Zero is the legacy whole-file stereo float layout.
    int64_t byte_offset = 0;
    int64_t channels = 2;
    int64_t encoding = 0;
};

class PcmFile {
public:
    PcmFile() = default;
    PcmFile(PcmFile&& other) noexcept;
    PcmFile& operator=(PcmFile&&) = delete;
    PcmFile(const PcmFile&) = delete;
    PcmFile& operator=(const PcmFile&) = delete;
    ~PcmFile();

    bool open(const char* path, Layout layout);
    int64_t frames() const { return layout_.frames; }
    bool read(int64_t start, size_t frames, float* output, std::vector<unsigned char>& scratch) const;
    void advise(int64_t start, size_t frames) const;

private:
    int fd_ = -1;
    Layout layout_;
    size_t frame_bytes_ = 0;
#ifdef __ANDROID__
    std::unique_ptr<Mp3Source> mp3_;
#endif
};

inline constexpr int64_t page_frames = 96000;
inline constexpr int64_t pcm_page_frames = 8192;
// One working page per supported active voice. PCM can be read directly in
// short windows; the AAC decoder uses its own fixed two-second seek grid.
inline constexpr size_t page_limit = 32;

// Owned by one playback or offline producer. The device callback never reads files.
class PcmPages {
public:
    using ReadPage = bool (*)(void* context, uint32_t index, int64_t start, size_t count,
                              float* output, std::vector<unsigned char>& scratch);
    using AdvisePage = void (*)(void* context, uint32_t index, int64_t start, size_t count);

    bool read(uint32_t index, int64_t source_frames, int64_t frame, size_t count, float* output,
              ReadPage fetch, AdvisePage advise, void* context, int64_t span = page_frames);
    bool read(const std::vector<PcmFile>& files, uint32_t index, int64_t frame,
              size_t frames, float* output);

private:
    struct Page {
        std::vector<float> stereo;
        uint64_t access = 0;
        int64_t start = -1;
        uint32_t source = 0;
        bool advised = false;
    };

    Page* load(uint32_t index, int64_t source_frames, int64_t start, int64_t span, ReadPage fetch, void* context);
    std::array<Page, page_limit> pages_;
    std::vector<unsigned char> scratch_;
    uint64_t access_ = 0;
};
} // namespace tapecut::android_audio
