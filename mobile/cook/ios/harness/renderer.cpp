#include "tapecut_renderer.h"

#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <sstream>
#include <string>
#include <vector>

using Assets = std::vector<std::vector<float>>;

static int read_source(void* context, uint32_t asset, int64_t start,
                       size_t frames, float* output) {
    const auto& assets = *static_cast<const Assets*>(context);
    if (asset >= assets.size() || start < 0) return 0;
    const auto& data = assets[asset];
    const size_t index = static_cast<size_t>(start) * TAPECUT_CHANNELS;
    const size_t length = frames * TAPECUT_CHANNELS;
    if (index > data.size() || length > data.size() - index) return 0;
    std::copy_n(data.begin() + index, length, output);
    return 1;
}

static int report(void*, int pass, int64_t done, int64_t total) {
    std::cout << pass << ' ' << done << ' ' << total << '\n' << std::flush;
    return 1;
}

int main(int argc, char** argv) {
    if (argc != 2) return EXIT_FAILURE;
    int64_t start, end;
    int normalize;
    float master;
    size_t source_count, track_count, clip_count;
    if (!(std::cin >> start >> end >> normalize >> master >> source_count >> track_count >> clip_count)) return EXIT_FAILURE;
    std::cin.ignore();
    Assets sources;
    for (size_t i = 0; i < source_count; ++i) {
        std::string path;
        std::getline(std::cin, path);
        std::ifstream stream(path, std::ios::binary | std::ios::ate);
        const auto bytes = stream.tellg();
        if (!stream || bytes <= 0 || bytes % (sizeof(float) * TAPECUT_CHANNELS) != 0) return EXIT_FAILURE;
        auto& buffer = sources.emplace_back(static_cast<size_t>(bytes) / sizeof(float));
        stream.seekg(0);
        if (!stream.read(reinterpret_cast<char*>(buffer.data()), bytes)) return EXIT_FAILURE;
    }
    std::vector<float> tracks(track_count);
    for (auto& gain : tracks) if (!(std::cin >> gain)) return EXIT_FAILURE;
    std::vector<TapeCutClip> clips(clip_count);
    for (auto& c : clips) {
        if (!(std::cin >> c.source >> c.track >> c.timeline_start >> c.source_start >> c.frames
                       >> c.fade_in >> c.fade_out >> c.gain)) return EXIT_FAILURE;
    }
    auto* plan = tapecut_plan_create(clips.data(), clips.size(), tracks.data(), tracks.size(), master);
    if (!plan) return EXIT_FAILURE;
    double applied_gain = 1;
    const int success = tapecut_write_wav(plan, read_source, &sources, start, end, normalize,
                                         -1.0, argv[1], report, nullptr, &applied_gain);
    tapecut_plan_destroy(plan);
    return success ? EXIT_SUCCESS : EXIT_FAILURE;
}
