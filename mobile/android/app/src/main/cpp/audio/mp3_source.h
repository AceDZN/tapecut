#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>

namespace tapecut::android_audio {

class Mp3Source {
public:
    static std::unique_ptr<Mp3Source> open(const std::string& path);
    ~Mp3Source();

    int channels() const;
    int sample_rate() const;
    int64_t frame_count() const;

    // Native-rate frames exclude encoder delay and padding when tagged.
    // Mono input is duplicated into the stereo output.
    int64_t native_frame_count() const;
    bool read_native(int64_t start, size_t count, float* stereo);

    // Reads project frames into interleaved 48 kHz stereo. Each reader owns
    // its decoder state and is used by a single producer.
    bool read(int64_t start, size_t count, float* stereo);

private:
    struct Reader;
    explicit Mp3Source(std::unique_ptr<Reader> reader);
    std::unique_ptr<Reader> reader_;
};

} // namespace tapecut::android_audio
