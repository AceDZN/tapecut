#include <jni.h>
#include <oboe/Oboe.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cerrno>
#include <cmath>
#include <limits>
#include <memory>
#include <string>
#include <vector>

#include "tapecut_renderer.h"
#include "pcm_source.h"

namespace {
constexpr int clip_fields = 5;
constexpr int64_t write_timeout_ns = 30'000'000;

void error(JNIEnv* env, const char* message) {
    if (env->ExceptionCheck()) return;
    const auto type = env->FindClass("java/io/IOException");
    if (type) env->ThrowNew(type, message);
}

class Utf16Path {
public:
    Utf16Path(JNIEnv* env, jstring value) {
        // JNI's modified UTF-8 cannot directly represent supplementary codepoints in filenames.
        if (!value) return;
        const jsize length = env->GetStringLength(value);
        const jchar* characters = env->GetStringChars(value, nullptr);
        if (!characters) return;
        try {
            for (jsize i = 0; i < length; ++i) {
                uint32_t code = characters[i];
                if (code == 0) {
                    path_.clear();
                    break;
                }
                if (code >= 0xd800 && code <= 0xdbff && i + 1 < length
                    && characters[i + 1] >= 0xdc00 && characters[i + 1] <= 0xdfff) {
                    code = 0x10000 + ((code - 0xd800) << 10) + (characters[++i] - 0xdc00);
                }
                if (code <= 0x7f) {
                    path_ += static_cast<char>(code);
                } else if (code <= 0x7ff) {
                    path_ += static_cast<char>(0xc0 | (code >> 6));
                    path_ += static_cast<char>(0x80 | (code & 0x3f));
                } else {
                    if (code > 0xffff) {
                        path_ += static_cast<char>(0xf0 | (code >> 18));
                        path_ += static_cast<char>(0x80 | ((code >> 12) & 0x3f));
                    } else {
                        path_ += static_cast<char>(0xe0 | (code >> 12));
                    }
                    path_ += static_cast<char>(0x80 | ((code >> 6) & 0x3f));
                    path_ += static_cast<char>(0x80 | (code & 0x3f));
                }
            }
        } catch (...) {
            path_.clear();
        }
        env->ReleaseStringChars(value, characters);
    }

    const char* get() const { return path_.empty() ? nullptr : path_.c_str(); }

private:
    std::string path_;
};

using tapecut::android_audio::PcmFile;
using tapecut::android_audio::PcmPages;

struct MixSource {
    PcmFile file;
    int64_t frames = 0;
    jobject aac_reader = nullptr;
    jmethodID read_method = nullptr;
};

struct Mix {
    explicit Mix(JNIEnv* env) : call_env(env) {}

    std::vector<MixSource> files;
    PcmPages pages;
    TapeCutPlan* plan = nullptr;
    size_t track_count = 0;
    std::vector<float> meter_scratch;
    JNIEnv* call_env;
    jfloatArray aac_samples = nullptr;

    ~Mix() {
        tapecut_plan_destroy(plan);
        if (aac_samples) call_env->DeleteGlobalRef(aac_samples);
        for (const auto& file : files) if (file.aac_reader) call_env->DeleteGlobalRef(file.aac_reader);
    }
};

bool read_page(void* context, uint32_t index, int64_t start, size_t count, float* output,
                std::vector<unsigned char>& scratch) {
    auto& mix = *static_cast<Mix*>(context);
    const auto& source = mix.files[index];
    if (!source.aac_reader) return source.file.read(start, count, output, scratch);
    auto* env = mix.call_env;
    env->CallVoidMethod(source.aac_reader, source.read_method, static_cast<jlong>(start),
                        static_cast<jint>(count), mix.aac_samples);
    if (env->ExceptionCheck()) return false;
    env->GetFloatArrayRegion(mix.aac_samples, 0, static_cast<jsize>(count * TAPECUT_CHANNELS), output);
    return !env->ExceptionCheck();
}

void advise_page(void* context, uint32_t index, int64_t start, size_t count) {
    const auto& source = static_cast<Mix*>(context)->files[index];
    if (!source.aac_reader) source.file.advise(start, count);
}

int read_frames(void* context, uint32_t index, int64_t frame, size_t count, float* output) {
    auto& mix = *static_cast<Mix*>(context);
    if (index >= mix.files.size()) return 0;
    const auto& source = mix.files[index];
    const auto span = source.aac_reader ? tapecut::android_audio::page_frames : tapecut::android_audio::pcm_page_frames;
    return mix.pages.read(index, source.frames, frame, count, output, read_page, advise_page, &mix, span);
}

constexpr int source_fields = 4;
constexpr int read_block = 4096;

struct Reader {
    PcmFile source;
    std::array<float, read_block * TAPECUT_CHANNELS> samples;
    std::vector<unsigned char> scratch;
};

struct Progress {
    JNIEnv* env;
    jobject listener;
    jmethodID callback;
    double scale = 0.5;
};

int update_progress(void* context, int pass, int64_t done, int64_t total) {
    const auto& progress = *static_cast<Progress*>(context);
    progress.env->CallVoidMethod(progress.listener, progress.callback,
                                 (pass - 1 + static_cast<double>(done) / total) * progress.scale);
    return !progress.env->ExceptionCheck();
}

struct Output {
    std::shared_ptr<oboe::AudioStream> stream;
    std::unique_ptr<oboe::LatencyTuner> latency;
    std::array<float, TAPECUT_BLOCK_FRAMES * TAPECUT_CHANNELS> buffer;

    ~Output() {
        if (stream) stream->close();
    }
};
} // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_com_tapecut_audio_NativeAudio_build(JNIEnv* env, jobject, jobjectArray paths,
                                         jlongArray layouts, jobjectArray aac_readers,
                                         jintArray references, jlongArray fields,
                                         jfloatArray clip_gains, jfloatArray track_gains, jfloat master) {
    const jsize source_count = env->GetArrayLength(paths);
    const jsize clip_count = env->GetArrayLength(clip_gains);
    const jsize track_count = env->GetArrayLength(track_gains);
    if (source_count > 256 || clip_count > 4096 || track_count > 128
        || env->GetArrayLength(layouts) != source_count * source_fields
        || env->GetArrayLength(aac_readers) != source_count
        || env->GetArrayLength(references) != clip_count * 2
        || env->GetArrayLength(fields) != clip_count * clip_fields) {
        error(env, "This arrangement exceeds the audio engine limits.");
        return 0;
    }
    try {
        auto mix = std::make_unique<Mix>(env);
        mix->files.reserve(source_count);
        mix->track_count = track_count;
        for (jsize i = 0; i < source_count; ++i) {
            const auto raw = static_cast<jstring>(env->GetObjectArrayElement(paths, i));
            const Utf16Path path(env, raw);
            env->DeleteLocalRef(raw);
            std::array<jlong, source_fields> layout;
            env->GetLongArrayRegion(layouts, i * source_fields, source_fields, layout.data());
            if (env->ExceptionCheck()) return 0;

            auto& source = mix->files.emplace_back();
            const auto aac = env->GetObjectArrayElement(aac_readers, i);
            if (aac) {
                if (layout[0] <= 0) {
                    error(env, "The AAC source has an invalid duration.");
                    return 0;
                }
                const auto type = env->GetObjectClass(aac);
                source.read_method = env->GetMethodID(type, "read", "(JI[F)V");
                source.aac_reader = env->NewGlobalRef(aac);
                env->DeleteLocalRef(type);
                env->DeleteLocalRef(aac);
                if (!source.read_method || !source.aac_reader) return 0;
                source.frames = layout[0];
                if (!mix->aac_samples) {
                    const auto scratch = env->NewFloatArray(tapecut::android_audio::page_frames * TAPECUT_CHANNELS);
                    if (!scratch) return 0;
                    mix->aac_samples = static_cast<jfloatArray>(env->NewGlobalRef(scratch));
                    env->DeleteLocalRef(scratch);
                    if (!mix->aac_samples) return 0;
                }
            } else {
                if (!source.file.open(path.get(), {layout[0], layout[1], layout[2], layout[3]})) {
                    error(env, "An audio source is unavailable. Prepare it again.");
                    return 0;
                }
                source.frames = source.file.frames();
            }
        }

        std::vector<jint> refs(clip_count * 2);
        std::vector<jlong> frames(clip_count * clip_fields);
        std::vector<jfloat> gains(clip_count);
        std::vector<jfloat> tracks(track_count);
        if (clip_count) {
            env->GetIntArrayRegion(references, 0, clip_count * 2, refs.data());
            env->GetLongArrayRegion(fields, 0, clip_count * clip_fields, frames.data());
            env->GetFloatArrayRegion(clip_gains, 0, clip_count, gains.data());
        }
        if (track_count) env->GetFloatArrayRegion(track_gains, 0, track_count, tracks.data());
        if (env->ExceptionCheck()) return 0;

        std::vector<TapeCutClip> clips;
        clips.reserve(clip_count);
        for (jsize i = 0; i < clip_count; ++i) {
            const jint source = refs[i * 2];
            const jint track = refs[i * 2 + 1];
            const jlong* range = frames.data() + i * clip_fields;
            if (source < 0 || source >= source_count || track < 0 || track >= track_count
                || range[1] < 0 || range[1] >= mix->files[source].frames || range[2] <= 0
                || range[2] > mix->files[source].frames - range[1]) {
                error(env, "A clip extends beyond its source audio.");
                return 0;
            }
            clips.push_back({static_cast<uint32_t>(source), static_cast<uint32_t>(track),
                             range[0], range[1], range[2], range[3], range[4], gains[i]});
        }
        mix->plan = tapecut_plan_create(clips.data(), clips.size(), tracks.data(), tracks.size(), master);
        if (!mix->plan) {
            error(env, "This arrangement contains an invalid clip range, fade, or gain.");
            return 0;
        }
        return reinterpret_cast<jlong>(mix.release());
    } catch (...) {
        error(env, "The audio engine could not prepare this arrangement.");
        return 0;
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_tapecut_audio_NativeAudio_destroy(JNIEnv* env, jobject, jlong handle) {
    auto* mix = reinterpret_cast<Mix*>(handle);
    if (mix) {
        mix->call_env = env;
        delete mix;
    }
}

extern "C" JNIEXPORT jfloat JNICALL
Java_com_tapecut_audio_NativeAudio_mix(JNIEnv* env, jobject, jlong handle, jlong from,
                                       jlong end, jlong frame, jint count, jfloatArray dest, jfloatArray meters) {
    auto* mix = reinterpret_cast<Mix*>(handle);
    std::array<float, TAPECUT_BLOCK_FRAMES * TAPECUT_CHANNELS> block;
    if (!mix || count < 0 || count > TAPECUT_BLOCK_FRAMES || env->GetArrayLength(dest) < count * TAPECUT_CHANNELS) {
        error(env, "Invalid audio output range.");
        return 0;
    }
    mix->call_env = env;
    int mixed;
    if (meters) {
        const size_t peaks_count = mix->track_count * TAPECUT_CHANNELS;
        if (env->GetArrayLength(meters) != static_cast<jsize>(peaks_count)) {
            error(env, "Invalid audio meter capacity.");
            return 0;
        }
        try {
            const size_t samples = static_cast<size_t>(count) * peaks_count;
            if (mix->meter_scratch.size() < samples) mix->meter_scratch.resize(samples);
        } catch (...) {
            error(env, "Could not allocate audio meters.");
            return 0;
        }
        std::array<float, 128 * TAPECUT_CHANNELS> peaks;
        mixed = tapecut_mix_with_meters(mix->plan, read_frames, mix, from, end, frame, count, block.data(),
                                        peaks.data(), mix->track_count, mix->meter_scratch.data());
        if (mixed != 0) env->SetFloatArrayRegion(meters, 0, peaks_count, peaks.data());
    } else {
        mixed = tapecut_mix(mix->plan, read_frames, mix, from, end, frame, count, block.data());
    }
    if (!mixed) {
        error(env, "Audio could not be read. Prepare the source and try again.");
        return 0;
    }
    float peak = 0;
    for (int i = 0; i < count * TAPECUT_CHANNELS; ++i) {
        peak = std::max(peak, std::abs(block[i]));
        block[i] = std::clamp(block[i], -1.0f, 1.0f);
    }
    env->SetFloatArrayRegion(dest, 0, count * TAPECUT_CHANNELS, block.data());
    return peak;
}

extern "C" JNIEXPORT jdouble JNICALL
Java_com_tapecut_audio_NativeAudio_render(JNIEnv* env, jobject, jlong handle, jlong start,
                                          jlong end, jboolean normalize, jdouble ceiling_db,
                                          jstring output, jstring checkpointPath, jstring checkpointKey, jobject listener) {
    auto* mix = reinterpret_cast<Mix*>(handle);
    const Utf16Path path(env, output);
    const Utf16Path checkpoint(env, checkpointPath);
    const Utf16Path key(env, checkpointKey);
    const auto type = env->GetObjectClass(listener);
    const auto callback = env->GetMethodID(type, "update", "(D)V");
    Progress progress {env, listener, callback};
    double gain;
    if (mix) mix->call_env = env;
    if (!mix || !path.get() || !callback || !tapecut_write_wav_checkpointed(mix->plan, read_frames, mix,
                 start, end, normalize, ceiling_db, path.get(), checkpoint.get(), key.get(), update_progress, &progress, &gain)) {
        error(env, "The WAV could not be rendered. Check the source audio and available storage.");
        return 0;
    }
    return gain;
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_tapecut_audio_NativeAudio_checkpointFrames(JNIEnv* env, jobject, jstring checkpointPath, jstring checkpointKey) {
    const Utf16Path checkpoint(env, checkpointPath);
    const Utf16Path key(env, checkpointKey);
    return tapecut_checkpoint_frames(checkpoint.get(), key.get());
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_tapecut_audio_NativeAudio_resample(JNIEnv* env, jobject, jstring input,
                                            jstring output, jint rate, jint channels, jfloatArray dest,
                                            jobject listener) {
    const Utf16Path in(env, input);
    const Utf16Path out(env, output);
    const auto count = env->GetArrayLength(dest);
    std::array<float, 4096> peaks;
    if (count > static_cast<jsize>(peaks.size())) {
        error(env, "The waveform resolution is too large.");
        return 0;
    }
    const auto type = env->GetObjectClass(listener);
    const auto callback = env->GetMethodID(type, "update", "(D)V");
    if (!callback) return 0;
    Progress progress {env, listener, callback, 1.0};
    const int64_t frames = tapecut_prepare_pcm_file_interruptible(in.get(), out.get(), rate, channels, peaks.data(),
                                                                  count, update_progress, &progress);
    if (!frames) {
        error(env, "The audio could not be prepared. Check the format and available storage.");
        return 0;
    }
    env->SetFloatArrayRegion(dest, 0, count, peaks.data());
    return frames;
}

extern "C" JNIEXPORT jlongArray JNICALL
Java_com_tapecut_audio_NativeAudio_inspectMp3(JNIEnv* env, jobject, jstring name) {
    const Utf16Path path(env, name);
    if (!path.get()) return nullptr;
    try {
        auto source = tapecut::android_audio::Mp3Source::open(path.get());
        if (!source || source->frame_count() <= 0) return nullptr;
        std::array<float, read_block * TAPECUT_CHANNELS> samples;
        const auto count = std::min<int64_t>(read_block, source->frame_count());
        if (!source->read(0, count, samples.data()) ||
            !source->read(source->frame_count() - count, count, samples.data())) return nullptr;
        const std::array<jlong, 3> details{source->frame_count(), source->channels(), source->sample_rate()};
        auto result = env->NewLongArray(details.size());
        if (result) env->SetLongArrayRegion(result, 0, details.size(), details.data());
        return result;
    } catch (...) {
        return nullptr;
    }
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_tapecut_audio_NativeAudio_openPcm(JNIEnv* env, jobject, jstring name, jlong frames,
                                           jlong byte_offset, jint channels, jint encoding) {
    const Utf16Path path(env, name);
    try {
        auto reader = std::make_unique<Reader>();
        if (reader->source.open(path.get(), {frames, byte_offset, channels, encoding})) {
            return reinterpret_cast<jlong>(reader.release());
        }
    } catch (...) {
        // Leave the opened descriptor owned by the temporary reader.
    }
    error(env, "The prepared audio is unavailable.");
    return 0;
}

extern "C" JNIEXPORT void JNICALL
Java_com_tapecut_audio_NativeAudio_closePcm(JNIEnv*, jobject, jlong handle) {
    delete reinterpret_cast<Reader*>(handle);
}

extern "C" JNIEXPORT void JNICALL
Java_com_tapecut_audio_NativeAudio_readPcm(JNIEnv* env, jobject, jlong handle, jlong frame,
                                           jint count, jfloatArray output) {
    auto* reader = reinterpret_cast<Reader*>(handle);
    if (!reader || count <= 0 || count > read_block
        || env->GetArrayLength(output) < count * TAPECUT_CHANNELS
        || !reader->source.read(frame, count, reader->samples.data(), reader->scratch)) {
        error(env, "Could not read the requested audio frames.");
        return;
    }
    env->SetFloatArrayRegion(output, 0, count * TAPECUT_CHANNELS, reader->samples.data());
}

namespace {
template <class Fetch>
void measure_overview(JNIEnv* env, jfloatArray output, jobject listener, int64_t frames,
                      float* samples, Fetch fetch, bool report_bins) {
    const auto bins = env->GetArrayLength(output);
    if (bins <= 0 || bins > 4096 || bins > frames) {
        error(env, "Invalid waveform resolution.");
        return;
    }
    const auto type = env->GetObjectClass(listener);
    const auto callback = env->GetMethodID(type, "update", "(D)V");
    if (!callback) return;
    Progress progress {env, listener, callback, 1.0};
    std::array<float, 4096> peaks {};
    int64_t bin = 0;
    int64_t next_bin = (frames + bins - 1) / bins;
    for (int64_t position = 0; position < frames;) {
        if (position % (read_block * 32) == 0) {
            const auto complete_bins = static_cast<jsize>(position * bins / frames);
            if (complete_bins > 0) env->SetFloatArrayRegion(output, 0, complete_bins, peaks.data());
            if (!update_progress(&progress, 1, report_bins ? complete_bins : position,
                                 report_bins ? bins : frames)) return;
        }
        const auto count = static_cast<size_t>(std::min<int64_t>(read_block, frames - position));
        if (!fetch(position, count, samples)) {
            error(env, "Could not read the source waveform.");
            return;
        }
        for (size_t frame = 0; frame < count; ++frame) {
            if (position + static_cast<int64_t>(frame) == next_bin) {
                ++bin;
                next_bin = ((bin + 1) * frames + bins - 1) / bins;
            }
            const float left = std::abs(samples[frame * TAPECUT_CHANNELS]);
            const float right = std::abs(samples[frame * TAPECUT_CHANNELS + 1]);
            peaks[bin] = std::max(peaks[bin], std::max(left, right));
        }
        position += count;
    }
    if (update_progress(&progress, 1, frames, frames)) {
        env->SetFloatArrayRegion(output, 0, bins, peaks.data());
    }
}
} // namespace

extern "C" JNIEXPORT void JNICALL
Java_com_tapecut_audio_NativeAudio_measurePcm(JNIEnv* env, jobject, jlong handle, jfloatArray output,
                                              jobject listener) {
    auto* reader = reinterpret_cast<Reader*>(handle);
    if (!reader) {
        error(env, "This source reader is closed.");
        return;
    }
    measure_overview(env, output, listener, reader->source.frames(), reader->samples.data(),
        [&](int64_t position, size_t count, float* samples) {
            return reader->source.read(position, count, samples, reader->scratch);
        }, false);
}

extern "C" JNIEXPORT void JNICALL
Java_com_tapecut_audio_NativeAudio_measureMp3(JNIEnv* env, jobject, jstring name, jfloatArray output,
                                              jobject listener) {
    const Utf16Path path(env, name);
    try {
        auto source = path.get() ? tapecut::android_audio::Mp3Source::open(path.get()) : nullptr;
        if (!source) {
            error(env, "The MP3 source is unavailable.");
            return;
        }
        std::array<float, read_block * TAPECUT_CHANNELS> samples;
        measure_overview(env, output, listener, source->native_frame_count(), samples.data(),
            [&](int64_t position, size_t count, float* stereo) {
                return source->read_native(position, count, stereo);
            }, true);
    } catch (...) {
        error(env, "Could not read the MP3 waveform.");
    }
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_tapecut_audio_NativeAudio_openOutput(JNIEnv*, jobject) {
    try {
        auto output = std::make_unique<Output>();
        oboe::AudioStreamBuilder builder;
        builder.setDirection(oboe::Direction::Output)
            ->setAudioApi(oboe::AudioApi::AAudio)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setUsage(oboe::Usage::Media)
            ->setSharingMode(oboe::SharingMode::Shared)
            ->setFormat(oboe::AudioFormat::Float)
            ->setFormatConversionAllowed(true)
            ->setChannelCount(TAPECUT_CHANNELS)
            ->setSampleRate(TAPECUT_SAMPLE_RATE)
            ->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium);
        if (builder.openStream(output->stream) != oboe::Result::OK) return 0;
        auto& stream = *output->stream;
        output->latency = std::make_unique<oboe::LatencyTuner>(stream);
        const auto target = std::min(stream.getBufferCapacityInFrames(),
                                     std::max(stream.getBufferSizeInFrames(), 3 * stream.getFramesPerBurst()));
        if (target > 0) {
            output->latency->setMinimumBufferSize(target);
            stream.setBufferSizeInFrames(target);
        }
        if (stream.requestStart() != oboe::Result::OK) return 0;
        return reinterpret_cast<jlong>(output.release());
    } catch (...) {
        return 0;
    }
}

extern "C" JNIEXPORT jint JNICALL
Java_com_tapecut_audio_NativeAudio_writeOutput(JNIEnv* env, jobject, jlong handle,
                                               jfloatArray samples, jint offset, jint frames) {
    auto* output = reinterpret_cast<Output*>(handle);
    if (offset < 0 || frames < 0 || frames > TAPECUT_BLOCK_FRAMES
        || env->GetArrayLength(samples) / TAPECUT_CHANNELS - offset < frames) return -1;
    env->GetFloatArrayRegion(samples, offset * TAPECUT_CHANNELS, frames * TAPECUT_CHANNELS, output->buffer.data());
    if (env->ExceptionCheck()) return -1;
    output->latency->tune();
    const auto result = output->stream->write(output->buffer.data(), frames, write_timeout_ns);
    if (result) return result.value();
    if (result.error() == oboe::Result::ErrorTimeout) return 0;
    return -1;
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_tapecut_audio_NativeAudio_readOutputFrame(JNIEnv*, jobject, jlong handle) {
    auto* output = reinterpret_cast<Output*>(handle);
    const auto stamp = output->stream->getTimestamp(CLOCK_MONOTONIC);
    if (stamp) return stamp.value().position;
    return output->stream->getFramesRead();
}

extern "C" JNIEXPORT jint JNICALL
Java_com_tapecut_audio_NativeAudio_outputUnderruns(JNIEnv*, jobject, jlong handle) {
    const auto count = reinterpret_cast<Output*>(handle)->stream->getXRunCount();
    return count ? count.value() : -1;
}

extern "C" JNIEXPORT void JNICALL
Java_com_tapecut_audio_NativeAudio_closeOutput(JNIEnv*, jobject, jlong handle) {
    delete reinterpret_cast<Output*>(handle);
}
