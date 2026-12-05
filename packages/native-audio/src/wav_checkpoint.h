#pragma once

#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <unistd.h>

namespace tapecut {
// Private to the current renderer build and device. A snapshot/asset digest from
// the repository keys the state. A content checksum detects torn or corrupt PCM.
constexpr uint64_t hash_seed = 14695981039346656037ULL;
inline uint64_t hash_bytes(uint64_t hash, const void* input, size_t size) {
    const auto* data = static_cast<const unsigned char*>(input);
    for (size_t i = 0; i < size; ++i) hash = (hash ^ data[i]) * 1099511628211ULL;
    return hash;
}

struct WavCheckpoint {
    uint32_t version = 1;
    uint32_t phase = 1;
    int64_t measured = 0;
    int64_t written = 0;
    float peak = 0;
    uint32_t random = 0x6d2b79f5;
    uint64_t pcm_hash = hash_seed;
    char key[65]{};
};

inline bool load_checkpoint(const char* path, const char* key, WavCheckpoint& state) {
    if (!path || !key || std::strlen(key) != 64) return false;
    FILE* f = std::fopen(path, "rb");
    if (!f) return false;
    WavCheckpoint data{};
    uint64_t hash = 0;
    bool valid = std::fread(&data, sizeof(data), 1, f) == 1 &&
        std::fread(&hash, sizeof(hash), 1, f) == 1 && std::fgetc(f) == EOF;
    std::fclose(f);
    valid = valid && hash == hash_bytes(hash_seed, &data, sizeof(data)) &&
        data.version == 1 && (data.phase == 1 || data.phase == 2) &&
        data.measured >= 0 && data.written >= 0 && data.written <= data.measured &&
        std::isfinite(data.peak) && data.peak >= 0 && std::memcmp(data.key, key, 65) == 0;
    if (valid) state = data;
    return valid;
}

inline bool save_checkpoint(const char* path, const WavCheckpoint& state, FILE* pcm = nullptr) {
    if (!path) return true;
    if (pcm && (std::fflush(pcm) || fsync(fileno(pcm)))) return false;
    std::string temporary = std::string(path) + ".tmp";
    FILE* out = std::fopen(temporary.c_str(), "wb");
    if (!out) return false;
    uint64_t hash = hash_bytes(hash_seed, &state, sizeof(state));
    bool ok = std::fwrite(&state, sizeof(state), 1, out) == 1 &&
        std::fwrite(&hash, sizeof(hash), 1, out) == 1 && std::fflush(out) == 0 && fsync(fileno(out)) == 0;
    if (std::fclose(out) != 0) ok = false;
    if (ok && std::rename(temporary.c_str(), path) == 0) return true;
    std::remove(temporary.c_str());
    return false;
}

inline bool resume_pcm(FILE* pcm, const WavCheckpoint& state, const unsigned char (&header)[44]) {
    if (!pcm) return false;
    unsigned char stored_header[44];
    if (std::fread(stored_header, 1, sizeof(stored_header), pcm) != sizeof(stored_header) ||
        std::memcmp(stored_header, header, sizeof(stored_header))) return false;
    std::array<unsigned char, 65536> data{};
    uint64_t hash = hash_seed;
    for (int64_t left = state.written * 4; left > 0;) {
        size_t size = static_cast<size_t>(std::min<int64_t>(left, data.size()));
        if (std::fread(data.data(), 1, size, pcm) != size) return false;
        hash = hash_bytes(hash, data.data(), size);
        left -= size;
    }
    const off_t length = static_cast<off_t>(44 + state.written * 4);
    return hash == state.pcm_hash && ftruncate(fileno(pcm), length) == 0 && fseeko(pcm, length, SEEK_SET) == 0;
}
}
