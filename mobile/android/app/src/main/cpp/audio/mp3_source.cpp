#include "mp3_source.h"

#define MINIMP3_ONLY_MP3
#define MINIMP3_FLOAT_OUTPUT
#define MINIMP3_NO_STDIO
#define MINIMP3_IMPLEMENTATION
#include "third_party/minimp3/minimp3_ex.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <fcntl.h>
#include <future>
#include <iterator>
#include <list>
#include <limits>
#include <mutex>
#include <optional>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>
#include <vector>

namespace tapecut::android_audio {
namespace {
constexpr int project_rate = 48000;
constexpr int taps = 96;
constexpr int phases = 1024;
constexpr double pi = 3.14159265358979323846;
constexpr int64_t block_frames = 4096;

struct IndexedFile {
    mp3dec_ex_t decoder{};
    void* mapping = MAP_FAILED;
    size_t size = 0;

    ~IndexedFile() {
        mp3dec_ex_close(&decoder);
        if (mapping != MAP_FAILED) munmap(mapping, size);
    }
};

struct FileKey {
    decltype(std::declval<struct stat>().st_dev) device;
    decltype(std::declval<struct stat>().st_ino) inode;
    decltype(std::declval<struct stat>().st_size) size;
    timespec modified;

    bool operator==(const FileKey& other) const {
        return device == other.device && inode == other.inode && size == other.size
            && modified.tv_sec == other.modified.tv_sec && modified.tv_nsec == other.modified.tv_nsec;
    }
};

std::shared_ptr<const IndexedFile> load_index(int fd, FileKey key) {
    auto file = std::make_shared<IndexedFile>();
    file->size = static_cast<size_t>(key.size);
    file->mapping = mmap(nullptr, file->size, PROT_READ, MAP_PRIVATE, fd, 0);
    if (file->mapping == MAP_FAILED) return nullptr;
    auto& decoder = file->decoder;
    if (mp3dec_ex_open_buf(&decoder, static_cast<const uint8_t*>(file->mapping),
                          file->size, MP3D_SEEK_TO_SAMPLE) != 0
        || decoder.info.layer != 3 || decoder.info.hz <= 0
        || decoder.info.channels < 1 || decoder.info.channels > 2
        || decoder.samples < static_cast<uint64_t>(decoder.info.channels)
        || decoder.samples > uint64_t(decoder.info.hz) * decoder.info.channels * 86400) return nullptr;

    // Xing/Info headers supply the gapless duration. Force the lazily built
    // frame index once so parallel readers can borrow the immutable index.
    if ((!decoder.indexes_built && mp3dec_ex_seek(&decoder, 1) != 0)
        || !decoder.index.num_frames || mp3dec_ex_seek(&decoder, 0) != 0) return nullptr;
    return file;
}

std::shared_ptr<const IndexedFile> index_file(int fd, FileKey key) {
    constexpr size_t cache_limit = 4;
    using Index = std::shared_ptr<const IndexedFile>;
    using Pending = std::shared_future<Index>;
    static std::mutex mutex;
    static std::list<std::pair<FileKey, Index>> cache;
    static std::list<std::pair<FileKey, Pending>> loading;

    std::optional<std::promise<Index>> promise;
    Pending pending;
    {
        const std::lock_guard<std::mutex> lock(mutex);
        const auto cached = std::find_if(cache.begin(), cache.end(),
            [&](const auto& entry) { return entry.first == key; });
        if (cached != cache.end()) {
            cache.splice(cache.begin(), cache, cached);
            return cache.front().second;
        }
        const auto existing = std::find_if(loading.begin(), loading.end(),
            [&](const auto& entry) { return entry.first == key; });
        if (existing != loading.end()) {
            pending = existing->second;
        } else {
            promise.emplace();
            loading.emplace_front(key, promise->get_future().share());
        }
    }
    if (pending.valid()) return pending.get();

    Index result;
    try {
        result = load_index(fd, key);
    } catch (...) {
        // Publish failure to current waiters and let a future open retry.
    }
    // The last reference can unmap an entire compressed original.
    Index evicted;
    {
        const std::lock_guard<std::mutex> lock(mutex);
        if (result) {
            // A full cache can reuse its oldest node. If allocating a new
            // node fails, the in-flight callers can still use the decoder.
            try {
                if (cache.size() == cache_limit) {
                    auto oldest = std::prev(cache.end());
                    evicted = std::move(oldest->second);
                    *oldest = {key, result};
                    cache.splice(cache.begin(), cache, oldest);
                } else {
                    cache.emplace_front(key, result);
                }
            } catch (const std::bad_alloc&) {
            }
        }
        promise->set_value(result);
        loading.remove_if([&](const auto& entry) { return entry.first == key; });
    }
    return result;
}

std::vector<float> make_filter(int source_rate) {
    std::vector<float> weights(taps * phases);
    const double cutoff = std::min(double(project_rate) / source_rate, 1.0) * 0.94;
    // Use the same phase grid and kernel as the shared native PCM converter.
    for (int phase = 0; phase < phases; ++phase) {
        float* row = weights.data() + phase * taps;
        double sum = 0;
        for (int tap = 0; tap < taps; ++tap) {
            const double distance = tap - taps / 2 + 1 - double(phase) / phases;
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

const std::vector<float>& filter(int rate) {
    // Layer III has a finite set of rates. Cache the kernel across voices.
    static std::mutex mutex;
    static std::list<std::pair<int, std::vector<float>>> filters;
    const std::lock_guard<std::mutex> lock(mutex);
    for (const auto& entry : filters) {
        if (entry.first == rate) return entry.second;
    }
    return filters.emplace_front(rate, make_filter(rate)).second;
}

} // namespace

struct Mp3Source::Reader {
    explicit Reader(std::shared_ptr<const IndexedFile> source)
        : indexed(std::move(source)), decoder(indexed->decoder),
          source_frames(static_cast<int64_t>(decoder.samples / decoder.info.channels)) {}

    bool decode(int64_t first, size_t count, float* output) {
        const uint64_t position = uint64_t(first) * decoder.info.channels;
        const size_t samples = count * decoder.info.channels;
        if ((decoder.last_error || decoder.cur_sample != position)
            && mp3dec_ex_seek(&decoder, position) != 0) return false;
        return mp3dec_ex_read(&decoder, output, samples) == samples;
    }

    bool window(int64_t first, int64_t last) {
        const int channels = decoder.info.channels;
        const auto previous_last = scratch_start + static_cast<int64_t>(scratch.size() / channels);
        int64_t overlap = 0;
        if (scratch_start >= 0 && first >= scratch_start && first < previous_last) {
            overlap = std::min(last, previous_last) - first;
            std::memmove(scratch.data(), scratch.data() + (first - scratch_start) * channels,
                         overlap * channels * sizeof(float));
        }
        scratch_start = -1;
        scratch.resize((last - first) * channels);
        if (first + overlap < last
            && !decode(first + overlap, last - first - overlap, scratch.data() + overlap * channels)) {
            return false;
        }
        scratch_start = first;
        return true;
    }

    // Each reader borrows the file and index, and has independent mutable
    // decoder state. Only IndexedFile closes or frees the shared resources.
    std::shared_ptr<const IndexedFile> indexed;
    mp3dec_ex_t decoder;
    int64_t source_frames;
    std::vector<float> scratch;
    int64_t scratch_start = -1;
};

Mp3Source::Mp3Source(std::unique_ptr<Reader> reader) : reader_(std::move(reader)) {}
Mp3Source::~Mp3Source() = default;

std::unique_ptr<Mp3Source> Mp3Source::open(const std::string& path) try {
    const int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) return nullptr;
    struct stat info{};
    std::shared_ptr<const IndexedFile> file;
    try {
        // minimp3's memory-buffer frame scanner accepts a signed int length.
        if (fstat(fd, &info) == 0 && S_ISREG(info.st_mode) && info.st_size > 0
            && info.st_size <= std::numeric_limits<int>::max()) {
#ifdef __APPLE__
            const timespec modified = info.st_mtimespec;
#else
            const timespec modified = info.st_mtim;
#endif
            file = index_file(fd, {info.st_dev, info.st_ino, info.st_size, modified});
        }
    } catch (...) {
        // The descriptor also needs closing if allocation or indexing failed.
    }
    close(fd);
    if (!file) return nullptr;
    return std::unique_ptr<Mp3Source>(new Mp3Source(std::make_unique<Reader>(std::move(file))));
} catch (const std::bad_alloc&) {
    return nullptr;
}

int Mp3Source::channels() const { return reader_->decoder.info.channels; }
int Mp3Source::sample_rate() const { return reader_->decoder.info.hz; }
int64_t Mp3Source::native_frame_count() const { return reader_->source_frames; }
int64_t Mp3Source::frame_count() const {
    return (reader_->source_frames * project_rate + sample_rate() / 2) / sample_rate();
}

bool Mp3Source::read_native(int64_t start, size_t count, float* stereo) {
    if (start < 0 || start > native_frame_count()
        || count > uint64_t(native_frame_count() - start) || (count && !stereo)) return false;
    if (!count) return true;
    if (!reader_->decode(start, count, stereo)) return false;
    if (channels() == 1) {
        for (size_t i = count; i > 0; --i) stereo[2 * i - 2] = stereo[2 * i - 1] = stereo[i - 1];
    }
    return true;
}

bool Mp3Source::read(int64_t start, size_t count, float* stereo) try {
    if (start < 0 || start > frame_count() || count > uint64_t(frame_count() - start)
        || (count && !stereo)) return false;
    if (!count) return true;
    const int rate = sample_rate();
    const int channel_count = channels();
    if (rate == project_rate) return read_native(start, count, stereo);

    const auto* weights = filter(rate).data();
    const int64_t source_frames = reader_->source_frames;
    const int64_t end = start + static_cast<int64_t>(count);
    for (int64_t frame = start; frame < end;) {
        const auto size = std::min(block_frames, end - frame);
        const int64_t first = std::max<int64_t>(0, frame * rate / project_rate - taps / 2);
        const int64_t last = std::min(source_frames,
            (frame + size - 1) * rate / project_rate + taps / 2 + 1);
        if (!reader_->window(first, last)) return false;
        for (int64_t i = 0; i < size; ++i) {
            const int64_t numerator = (frame + i) * rate;
            const int64_t base = std::min(source_frames - 1, numerator / project_rate);
            const auto* input = reader_->scratch.data();
            const float* row = weights + (numerator % project_rate) * phases / project_rate * taps;
            const int64_t first_tap = base - taps / 2 + 1;
            double left = 0;
            double right = 0;
            if (first_tap >= 0 && first_tap + taps <= source_frames) {
                const float* sample = input + (first_tap - first) * channel_count;
                if (channel_count == 2) {
                    for (int tap = 0; tap < taps; ++tap) {
                        left += sample[2 * tap] * row[tap];
                        right += sample[2 * tap + 1] * row[tap];
                    }
                } else {
                    for (int tap = 0; tap < taps; ++tap) left += sample[tap] * row[tap];
                }
            } else {
                for (int tap = 0; tap < taps; ++tap) {
                    const auto index = std::clamp(first_tap + tap, int64_t(0), source_frames - 1);
                    const auto offset = (index - first) * channel_count;
                    left += input[offset] * row[tap];
                    if (channel_count == 2) right += input[offset + 1] * row[tap];
                }
            }
            stereo[0] = static_cast<float>(left);
            stereo[1] = channel_count == 2 ? static_cast<float>(right) : stereo[0];
            stereo += 2;
        }
        frame += size;
    }
    return true;
} catch (const std::bad_alloc&) {
    return false;
}
} // namespace tapecut::android_audio
