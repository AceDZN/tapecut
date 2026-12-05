#include "tapecut_renderer.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>
#include <sys/wait.h>
#include <unistd.h>
#include <vector>

namespace {
constexpr int64_t length = 300001;
const std::string key(64, 'a');
struct Run { int stop_phase; std::array<int64_t, 3> first{-1, -1, -1}; };

int read(void*, uint32_t, int64_t start, size_t frames, float* pcm) {
    for (size_t i = 0; i < frames; ++i) {
        pcm[2*i] = static_cast<float>(std::sin((start+i) * 0.12) * 0.35);
        pcm[2*i+1] = static_cast<float>(std::cos((start+i) * 0.04) * 0.75);
    }
    return 1;
}

int observe(void* context, int phase, int64_t done, int64_t) {
    auto& run = *static_cast<Run*>(context);
    if (run.first[phase] < 0) run.first[phase] = done;
    if (phase == run.stop_phase && done > 120000) _exit(73);
    return 1;
}

std::vector<char> bytes(const std::filesystem::path& file) {
    std::ifstream in(file, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), {}};
}
}

int main() {
    auto root = std::filesystem::temp_directory_path() / ("tapecut-resume-" + std::to_string(getpid()));
    assert(std::filesystem::create_directory(root));
    const auto full = root / "complete.wav", partial = root / "partial.wav", journal = root / "checkpoint";
    TapeCutClip clip{0, 0, 0, 0, length, 100, 500, 0.8f};
    float track = 1;
    auto* plan = tapecut_plan_create(&clip, 1, &track, 1, 1);
    double gain = 0;
    assert(tapecut_write_wav(plan, read, nullptr, 0, length, 1, -1, full.c_str(), nullptr, nullptr, &gain));
    auto run = [&](Run& context) {
        return tapecut_write_wav_checkpointed(plan, read, nullptr, 0, length, 1, -1, partial.c_str(),
            journal.c_str(), key.c_str(), observe, &context, &gain);
    };
    auto interrupt = [&](int phase) {
        pid_t pid = fork();
        assert(pid >= 0);
        if (pid == 0) {
            Run worker{phase};
            run(worker);
            _exit(99);
        }
        int status;
        assert(waitpid(pid, &status, 0) == pid && WIFEXITED(status) && WEXITSTATUS(status) == 73);
    };
    interrupt(1);
    assert(tapecut_checkpoint_frames(journal.c_str(), key.c_str()) == -1);
    Run measured{0};
    assert(run(measured) && measured.first[1] >= 96000);
    assert(bytes(partial) == bytes(full));
    std::filesystem::remove(journal);
    interrupt(2);
    assert(tapecut_checkpoint_frames(journal.c_str(), key.c_str()) >= 96000);
    Run resumed{0};
    assert(run(resumed) && resumed.first[1] == -1 && resumed.first[2] >= 96000);
    assert(bytes(partial) == bytes(full));
    // Stale bytes in an interrupted output must trigger a fresh second pass.
    std::fstream edit(partial, std::ios::binary | std::ios::in | std::ios::out);
    edit.seekp(1234); edit.put(0x7f); edit.close();
    Run damaged{0};
    assert(run(damaged) && damaged.first[1] == -1 && damaged.first[2] == 0);
    assert(bytes(partial) == bytes(full));
    assert(tapecut_checkpoint_frames(journal.c_str(), std::string(64, 'b').c_str()) == -1);
    std::filesystem::remove_all(root);
    tapecut_plan_destroy(plan);
    std::cout << "WAV checkpoint: real worker termination in both passes, bit-identical resumed PCM, "
                 "stale identity rejection and corrupt output recovery passed.\n";
}
