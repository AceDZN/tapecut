package com.tapecut.audio.test;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.ContextWrapper;
import android.os.Bundle;
import android.os.SystemClock;
import com.tapecut.audio.AacPageReader;
import com.tapecut.audio.PreparedSource;
import com.tapecut.audio.TapeCutAudio;
import com.tapecut.storage.ImportJobs;
import com.tapecut.storage.TapeCutStorage;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.Arrays;
import kotlin.Unit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class AudioFixtureInstrumentation extends Instrumentation {
    private boolean longAudio;
    private boolean aacSeek;
    private boolean aacTail;
    private boolean mp3Tail;
    private boolean mp3Only;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        longAudio = "true".equals(arguments.getString("longAudio"));
        aacSeek = "true".equals(arguments.getString("aacSeek"));
        aacTail = "true".equals(arguments.getString("aacTail"));
        mp3Tail = "true".equals(arguments.getString("mp3Tail"));
        mp3Only = "true".equals(arguments.getString("mp3Only"));
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            result.putString("stream", "\n" + runFixture() + "\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            result.putString("stream", "\n" + android.util.Log.getStackTraceString(failure) + "\n");
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private String runFixture() throws Exception {
        Context context = getTargetContext();
        File folder = new File(context.getCacheDir(), "audio-instrumentation-" + System.nanoTime());
        require(folder.mkdirs(), "Could not create the test fixture folder.");
        File source = new File(folder, "Fixture ♫ 🎧.wav");
        File pcm = new File(folder, "canonical 📼.f32");
        File wav = new File(folder, "render.wav");
        File video = new File(folder, "fixture.mp4");
        File videoPcm = new File(folder, "video.f32");
        File cancelled = new File(folder, "cancelled.wav");
        try (TapeCutAudio audio = new TapeCutAudio(context)) {
            Context isolated = new ContextWrapper(context) {
                @Override public File getFilesDir() { return directory(folder, "files"); }
                @Override public File getCacheDir() { return directory(folder, "cache"); }
            };
            var storage = new TapeCutStorage(isolated, audio);
            if (mp3Only) return "PASS audio fixtures: indexed MP3" + checkMp3Fixtures(storage, audio, folder);
            writeSignal(source);
            PreparedSource prepared = audio.prepare(source, pcm);
            require(prepared.getFrames() == 48_000 && prepared.getChannels() == 1, "Wrong WAV source format.");
            require(pcm.length() == 48_000 * 8, "Wrong canonical PCM size.");
            require(prepared.getPeaks().stream().mapToDouble(v -> v).max().orElse(0) > 0.3, "No waveform peak.");
            require(Math.abs(firstNonzeroStereo(pcm)) > 0, "WAV preview has no PCM.");

            copyAsset("fixture.mp4", video);
            PreparedSource decoded = audio.prepare(video, videoPcm);
            require(decoded.getFrames() == 38_400, "AAC edit-list duration differs: " + decoded.getFrames());
            require(decoded.getPeaks().stream().mapToDouble(v -> v).max().orElse(0) > 0.03, "The video audio was silent.");
            require(videoPcm.length() == decoded.getFrames() * 8, "Video PCM length differs from source metadata.");
            require(decoded.getStreamIndex() == 1 && decoded.getChannels() == 2 &&
                decoded.getOriginalSampleRate() == 44_100 && decoded.getCodec().equals("audio/mp4a-latm"),
                "The default track does not reflect the first supported container audio track.");
            var secondPcm = new File(folder, "second.f32");
            PreparedSource second = audio.prepare(video, secondPcm, 2);
            require(second.getStreamIndex() == 2 && second.getChannels() == 1 && second.getOriginalSampleRate() == 48_000 &&
                second.getFrames() == 38_400, "Explicit selection returned the wrong audio stream.");
            require(!Arrays.equals(Files.readAllBytes(secondPcm.toPath()), Files.readAllBytes(videoPcm.toPath())),
                "Distinct streams produced identical audio.");
            try {
                audio.prepare(video, new File(folder, "missing.f32"), 0);
                throw new AssertionError("Video track index 0 was incorrectly accepted as audio.");
            } catch (IllegalArgumentException expected) {
                require(expected.getMessage().contains("requested audio track"), "Unexpected track error.");
            }

            var id = java.util.UUID.randomUUID().toString();
            try {
                JSONObject stored;
                try (var input = new java.io.FileInputStream(video)) {
                    stored = storage.store(input, "Original.mp4", "video/mp4", id, 2);
                }
                require(stored.getInt("streamIndex") == 2 && stored.getInt("channels") == 1 &&
                    stored.getInt("originalSampleRate") == 48_000, "Storage omitted the selected stream metadata.");
                require(storage.pcm(id).delete(), "Could not evict the fixture-only PCM cache.");
                File rebuilt = storage.ensurePcm(id);
                require(Arrays.equals(Files.readAllBytes(secondPcm.toPath()), Files.readAllBytes(rebuilt.toPath())),
                    "Cache recovery decoded a different stream.");
            } finally {
                storage.remove(id);
            }

            testImportBatch(storage, source);
            JSONObject project = plan(pcm);
            int start = 777;
            int end = 20_321;
            double[] progress = {0};
            double gain = audio.render(project, start, end, true, wav, -1, null, null, update -> {
                require(update >= progress[0] && update <= 1, "Invalid WAV render progress.");
                progress[0] = update;
                return Unit.INSTANCE;
            });
            require(gain > 1 && progress[0] == 1, "WAV normalization did not finish.");
            require(wav.length() == 44 + (end - start) * 4, "The export did not preserve frame boundaries.");
            require(readPeak(wav) >= 29203 && readPeak(wav) <= 29206, "Unexpected normalized PCM peak.");

            try {
                audio.render(project, start, end, false, cancelled, -1, null, null, update -> {
                    if (update > 0.6) throw new java.util.concurrent.CancellationException("fixture cancellation");
                    return Unit.INSTANCE;
                });
                throw new AssertionError("Export ignored cancellation.");
            } catch (java.util.concurrent.CancellationException expected) {
                require(!cancelled.exists(), "Cancelled output was promoted.");
            }
            require(folder.listFiles((dir, name) -> name.endsWith(".part")).length == 0, "Temporary render was left behind.");

            File paritySource = new File(folder, "parity-source.wav");
            File parityPcm = new File(folder, "parity.f32");
            File parityWav = new File(folder, "parity.wav");
            copyAsset("parity-source.wav", paritySource);
            audio.prepare(paritySource, parityPcm);
            audio.render(plan(parityPcm), start, end, true, parityWav, -1, null, null, update -> Unit.INSTANCE);
            byte[] parityReference;
            try (InputStream input = getContext().getAssets().open("parity-reference.wav")) {
                parityReference = input.readAllBytes();
            }
            require(Arrays.equals(parityReference, Files.readAllBytes(parityWav.toPath())),
                "Android PCM16 WAV export differs from the host C++ fixture.");
            testPagedParity(storage, audio, paritySource, new File(folder, "paged.wav"), parityReference);
            testEviction(storage);
            String longEvidence = longAudio ? "\n" + benchmarkLong(storage, audio, folder) : "";
            if (aacSeek) longEvidence += "\n" + compareAacSeek(storage, audio, folder);
            if (aacTail) longEvidence += "\n" + benchmarkCompressedTail(storage, audio, folder, "AAC", "m4a", "audio/mp4", "aac-seek", 48_000);
            if (mp3Tail) longEvidence += checkMp3Fixtures(storage, audio, folder);

            bringTapeCutForward(context);
            audio.play(project, 6000, 24_000, true, 1200, 4000);
            boolean advanced = false;
            boolean wrapped = false;
            boolean signal = false;
            boolean metered = false;
            long previous = 0;
            long deadline = SystemClock.elapsedRealtime() + 2500;
            while (SystemClock.elapsedRealtime() < deadline && !(advanced && wrapped && signal && metered)) {
                SystemClock.sleep(15);
                var state = audio.state();
                require(state.getError() == null, "Native output failed: " + state.getError());
                require(state.getPlaying(), "Playback stopped unexpectedly.");
                require(state.getFrame() >= 5200 && state.getFrame() <= 25_200, "Loop escaped the requested range.");
                advanced |= state.getFrame() > 7200;
                wrapped |= previous > state.getFrame();
                signal |= state.getPeak() > 0.03;
                var peaks = state.getTrackPeaks();
                metered |= peaks.getOrDefault("first", 0f) > 0.03 && peaks.getOrDefault("second", 0f) > 0.03 &&
                    peaks.getOrDefault("muted", -1f) == 0f;
                previous = state.getFrame();
            }
            require(advanced && wrapped && signal && metered, "Rendered signal did not advance and loop through device output.");
            long paused = audio.pause();
            SystemClock.sleep(100);
            require(!audio.state().getPlaying() && audio.state().getFrame() == paused, "Paused audio kept advancing.");

            return "PASS audio fixtures: WAV mono 44.1→48 kHz, stereo AAC/MP4 extraction (" + decoded.getFrames()
                + " frames), exact " + (end - start) + "-frame WAV, stream 1 default / stream 2 restore, peak " + readPeak(wav)
                + ", host/device WAV and direct/original parity, cache eviction, cancellation, focused playback, "
                + "track meters, loop wrap, pause, and partial import with copy/preview cancellation." + longEvidence;
        } finally {
            deleteTree(folder);
        }
    }

    private String compareAacSeek(TapeCutStorage storage, TapeCutAudio audio, File folder) throws Exception {
        File encoded = new File(folder, "seek-five-minutes.m4a");
        File baselineFile = new File(folder, "aac-complete.f32");
        copyAsset("seek-five-minutes.m4a", encoded);
        long time = SystemClock.elapsedRealtime();
        PreparedSource baseline = audio.prepare(encoded, baselineFile, 0);
        long baselineTime = SystemClock.elapsedRealtime() - time;
        require(baseline.getFrames() == 300 * 48_000L, "Unexpected five-minute AAC baseline extent.");
        int block = 96_000;
        float[] page = new float[block * 2];
        byte[] bytes = new byte[page.length * 4];
        var expected = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        double maxDiff = 0;
        double sumSquares = 0;
        long maxAt = 0;
        time = SystemClock.elapsedRealtime();
        try (var seeker = AacPageReader.create(encoded, 0); var baselinePcm = new RandomAccessFile(baselineFile, "r")) {
            require(seeker != null, "The five-minute fixture failed the AAC seek capability probe.");
            require(seeker.getLayout().getFrames() == baseline.getFrames(), "AAC seek has a different frame count.");
            for (long offset = 0; offset < baseline.getFrames(); offset += block) {
                int count = (int) Math.min(block, baseline.getFrames() - offset);
                seeker.read(offset, count, page);
                baselinePcm.readFully(bytes, 0, count * 8);
                for (int i = 0; i < count * 2; i++) {
                    double diff = Math.abs(expected.get(i) - page[i]);
                    if (diff > maxDiff) {
                        maxDiff = diff;
                        maxAt = offset + i / 2;
                    }
                    sumSquares += diff * diff;
                }
            }
            android.util.Log.i("TapeCutFixture", "AAC seek format " + seeker.getLayout() + ": sequential max " +
                maxDiff + " at " + maxAt + ", RMS " + Math.sqrt(sumSquares / (baseline.getFrames() * 2)));
            long[] offsets = {baseline.getFrames() - 784, 45, 8810421, 981, 5_777_997};
            for (long offset : offsets) {
                seeker.read(offset, 512, page);
                baselinePcm.seek(offset * 8);
                baselinePcm.readFully(bytes, 0, 512 * 8);
                for (int i = 0; i < 1024; i++) {
                    require(Math.abs(expected.get(i) - page[i]) <= 0.004, "Incorrect random AAC seek at " + offset);
                }
            }
        }
        double rms = Math.sqrt(sumSquares / (baseline.getFrames() * 2));
        require(maxDiff <= 0.004 && rms <= 0.0001, "AAC comparison exceeded tolerance; max " + maxDiff +
            " at " + maxAt + ", RMS " + rms);
        testAacStorage(storage, audio, encoded, baselineFile, folder);
        baselineFile.delete();
        return "AAC seek compare: all " + baseline.getFrames() + " five-minute frames, max difference " + maxDiff +
            ", RMS " + rms + "; complete decode " + baselineTime + " ms, sequential seek pages " +
            (SystemClock.elapsedRealtime() - time) + " ms, random head and tail reads passed.";
    }

    private void testAacStorage(TapeCutStorage storage, TapeCutAudio audio, File encoded, File baseline, File folder)
        throws Exception {
        String id = java.util.UUID.randomUUID().toString();
        try {
            JSONObject record;
            try (var input = new java.io.FileInputStream(encoded)) {
                record = storage.store(input, encoded.getName(), "audio/mp4", id, 0);
            }
            require("aac-seek".equals(record.optString("previewAccess")) &&
                "preparing".equals(record.optString("peakState")) && record.getLong("previewFrames") == 96_000,
                "Import did not admit the validated MP4 as seekable: " + record.optString("previewAccess"));
            require(!storage.pcm(id).exists(), "Seekable AAC import wrote a decoded cache.");
            File pagedWav = new File(folder, "aac-seek.wav");
            File baselineWav = new File(folder, "aac-original.wav");
            long end = record.getLong("frames");
            long start = end - 122_291;
            var expected = plan(baseline).put("clips",
                new JSONArray().put(clip("first", 0, start, end, 0.5, 300, 340)));
            audio.render(expected, 0, end - start, false, baselineWav, -1, null, null, p -> Unit.INSTANCE);
            var direct = new JSONObject(expected.toString());
            storage.withRenderSources(java.util.Collections.singletonList(id), () -> Unit.INSTANCE, files -> {
                try {
                    files.get(id).putInto(direct.getJSONArray("sources").getJSONObject(0));
                    audio.render(direct, 0, end - start, false, pagedWav, -1, null, null, p -> Unit.INSTANCE);
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
                return Unit.INSTANCE;
            });
            requireNearWav(baselineWav, pagedWav, 4);

            var ids = new JSONArray().put(id);
            var update = storage.sourceMetadata(ids).getJSONArray("sources").getJSONObject(0);
            require(update.getString("peakState").equals("preparing") || update.getString("peakState").equals("ready"),
                "Coarse peak preparation did not start.");
            long deadline = SystemClock.elapsedRealtime() + 45_000;
            while (update.getString("peakState").equals("preparing") && SystemClock.elapsedRealtime() < deadline) {
                SystemClock.sleep(100);
                update = storage.sourceMetadata(ids).getJSONArray("sources").getJSONObject(0);
            }
            require(update.getString("peakState").equals("ready") && update.getJSONArray("peaks").length() == 256
                && update.getLong("previewFrames") == end, "Exact coarse peaks did not finish: " + update);
            require(!storage.pcm(id).exists(), "Coarse peak preparation created a decoded AAC cache.");
        } finally {
            storage.remove(id);
        }
    }

    private String checkMp3Fixtures(TapeCutStorage storage, TapeCutAudio audio, File folder) throws Exception {
        return "\n" + benchmarkCompressedTail(storage, audio, folder, "MP3 CBR", "mp3", "audio/mpeg", "mp3-seek", 44_100)
            + "\n" + benchmarkCompressedTail(storage, audio, folder, "MP3 VBR", "vbr.mp3", "audio/mpeg", "mp3-seek", 48_000);
    }

    private String benchmarkCompressedTail(TapeCutStorage storage, TapeCutAudio audio, File folder,
                                           String format, String extension, String mimeType, String seekMode,
                                           int expectedRate) throws Exception {
        File encoded = new File(folder, "one-hour-marker." + extension);
        copyAsset("long-marker." + extension, encoded);
        String id = java.util.UUID.randomUUID().toString();
        long time = SystemClock.elapsedRealtime();
        try {
            JSONObject record;
            try (var input = new java.io.FileInputStream(encoded)) {
                long stageDeadline = SystemClock.elapsedRealtime() + 20_000;
                record = storage.store(input, "One hour " + format + " marker", mimeType, id, 0, encoded.length(),
                    () -> {
                        require(SystemClock.elapsedRealtime() < stageDeadline, "Bounded " + format + " import took over 20s.");
                        return Unit.INSTANCE;
                    }, (stage, progress) -> {
                        require(!stage.equals("Reading audio") || progress == null,
                            "Long fixture fell back to full PCM staging.");
                        return Unit.INSTANCE;
                    });
            }
            long importMs = SystemClock.elapsedRealtime() - time;
            long frames = record.getLong("frames");
            require(frames == 172_800_000 && record.getString("previewAccess").equals(seekMode) &&
                    record.getInt("originalSampleRate") == expectedRate,
                "One-hour native import was not available through bounded seeking: " + record);
            require(!storage.pcm(id).exists(), "One-hour " + format + " import wrote full PCM.");
            if (seekMode.equals("mp3-seek")) {
                // Simulate a previously imported source with unchanged
                // original bytes and a compatible saved duration.
                JSONObject legacy = storage.metadata(id);
                legacy.remove("previewAccess");
                legacy.remove("mp3SeekVersion");
                File metadata = new File(storage.original(id).getParentFile(), "source.json");
                Files.write(metadata.toPath(), legacy.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            }
            var values = new float[24_000 * 2];
            var frequency = new int[2];
            File rendered = new File(folder, "one-hour-tail.wav");
            long clipFrames = 24_000;
            long lastSecond = frames - 48_000;
            var project = plan(encoded).put("clips",
                new JSONArray().put(clip("first", 0, lastSecond + 12_000, lastSecond + 12_000 + clipFrames, 1, 0, 0)));
            time = SystemClock.elapsedRealtime();
            storage.withRenderSources(java.util.Collections.singletonList(id), () -> Unit.INSTANCE, files -> {
                var source = files.get(id);
                try (var reader = source.open()) {
                    readStereo(reader, 12_000, values);
                    frequency[0] = risingCrossings(values);
                    readStereo(reader, lastSecond + 12_000, values);
                    frequency[1] = risingCrossings(values);
                    readStereo(reader, 12_000, values);
                    require(risingCrossings(values) == frequency[0], "Opening the tail misaligned a subsequent head read.");
                    source.putInto(project.getJSONArray("sources").getJSONObject(0));
                    audio.render(project, 0, clipFrames, false, rendered, -1, null, null, p -> Unit.INSTANCE);
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
                return Unit.INSTANCE;
            });
            if (seekMode.equals("mp3-seek")) {
                JSONObject migrated = storage.metadata(id);
                require(migrated.getString("previewAccess").equals(seekMode) &&
                    migrated.getString("id").equals(id) && migrated.getLong("frames") == frames &&
                    migrated.getString("sha256").equals(record.getString("sha256")),
                    "Legacy MP3 migration altered source identity or duration.");
            }
            long readAndRenderMs = SystemClock.elapsedRealtime() - time;
            require(Math.abs(frequency[0] - 96) <= 1 && Math.abs(frequency[1] - 369) <= 2,
                "One-hour " + format + " head/tail marker frequencies differ: " + frequency[0] + " / " + frequency[1]);
            require(rendered.length() == 44 + clipFrames * 4 && !storage.pcm(id).exists(),
                "Late " + format + " export changed frame count or created full PCM.");
            try (var input = new RandomAccessFile(rendered, "r")) {
                input.seek(44);
                int crossings = 0;
                int previous = 0;
                while (input.getFilePointer() < rendered.length()) {
                    int sample = Short.reverseBytes(input.readShort());
                    input.readShort();
                    if (previous < 0 && sample >= 0) crossings++;
                    previous = sample;
                }
                require(Math.abs(crossings - 369) <= 2, "Rendered " + format + " tail did not contain the late marker.");
            }

            bringTapeCutForward(getTargetContext());
            storage.withRenderSources(java.util.Collections.singletonList(id), () -> Unit.INSTANCE, files -> {
                try { files.get(id).putInto(project.getJSONArray("sources").getJSONObject(0)); }
                catch (org.json.JSONException failure) { throw new IllegalStateException(failure); }
                audio.play(project, 0, clipFrames, true, lastSecond + 12_000, 0);
                long deadline = SystemClock.elapsedRealtime() + 4_000;
                boolean heard = false;
                while (SystemClock.elapsedRealtime() < deadline && !heard) {
                    SystemClock.sleep(20);
                    var state = audio.state();
                    require(state.getError() == null, "Seekable " + format + " could not start native playback: " + state.getError());
                    heard = state.getPeak() > 0.02 && state.getFrame() > lastSecond + 12_001;
                }
                audio.pause();
                require(heard, "The late " + format + " range did not advance through the native output stream.");
                return Unit.INSTANCE;
            });
            String overviewEvidence = seekMode.equals("mp3-seek") ? measureMp3Overview(storage, id) : "";
            return "One-hour seekable " + format + ": original " + encoded.length() + " B, decoded disk cache 0 B, import "
                + importMs + " ms, head→tail→head and exact " + clipFrames + "-frame tone export " +
                readAndRenderMs + " ms, native late-range playback passed." + overviewEvidence;
        } finally {
            storage.remove(id);
        }
    }

    private static String measureMp3Overview(TapeCutStorage storage, String id) throws Exception {
        JSONArray ids = new JSONArray().put(id);
        long begin = SystemClock.elapsedRealtime();
        long firstVisible = -1;
        int priorCoverage = 0;
        while (SystemClock.elapsedRealtime() - begin < 120_000) {
            JSONObject update = storage.sourceMetadata(ids).getJSONArray("sources").getJSONObject(0);
            String state = update.getString("peakState");
            require(!state.equals("failed"), "Native MP3 overview failed: " + update);
            long elapsed = SystemClock.elapsedRealtime() - begin;
            if (state.equals("ready")) {
                JSONArray peaks = update.getJSONArray("peaks");
                require(peaks.length() == 256 && peaks.getDouble(0) > 0.02 && peaks.getDouble(255) > 0.02,
                    "Full MP3 overview has no real signal at its endpoints.");
                require(!storage.pcm(id).exists(), "MP3 overview created a full decoded cache.");
                return " First measured waveform " + (firstVisible < 0 ? elapsed : firstVisible)
                    + " ms, full exact source overview " + elapsed + " ms.";
            }
            JSONArray prefix = update.optJSONArray("overviewPeaks");
            if (prefix != null && prefix.length() > 0) {
                require(prefix.length() >= priorCoverage && prefix.length() < 256 && prefix.getDouble(0) > 0.02
                    && update.getLong("overviewFrames") > 0 && update.getLong("overviewFrames") < 172_800_000,
                    "Visible overview includes invalid coverage: " + update);
                priorCoverage = prefix.length();
                if (firstVisible < 0) firstVisible = elapsed;
            }
            SystemClock.sleep(50);
        }
        throw new IllegalStateException("Native MP3 overview did not finish within two minutes.");
    }

    private static void readStereo(com.tapecut.audio.PcmReader reader, long start, float[] output) {
        float[] block = new float[4096 * 2];
        for (int offset = 0; offset < output.length / 2; offset += block.length / 2) {
            int frames = Math.min(block.length, output.length - offset * 2) / 2;
            reader.read(start + offset, frames, block);
            System.arraycopy(block, 0, output, offset * 2, frames * 2);
        }
    }

    private static int risingCrossings(float[] stereo) {
        int crossings = 0;
        for (int i = 2; i < stereo.length; i += 2) if (stereo[i - 2] < 0 && stereo[i] >= 0) crossings++;
        return crossings;
    }

    private static void requireNearWav(File expected, File actual, int steps) throws Exception {
        require(expected.length() == actual.length(), "Paged AAC WAV output length differs.");
        try (var a = new RandomAccessFile(expected, "r"); var b = new RandomAccessFile(actual, "r")) {
            a.seek(44);
            b.seek(44);
            while (a.getFilePointer() < a.length()) {
                int x = Short.reverseBytes(a.readShort());
                int y = Short.reverseBytes(b.readShort());
                require(Math.abs(x - y) <= steps, "Paged AAC render differs at byte " + a.getFilePointer());
            }
        }
    }

    private void testPagedParity(TapeCutStorage storage, TapeCutAudio audio, File source, File output, byte[] expected)
        throws Exception {
        String id = java.util.UUID.randomUUID().toString();
        try {
            try (InputStream input = new java.io.FileInputStream(source)) {
                storage.store(input, "Parity source.wav", "audio/wav", id, 0);
            }
            require(!storage.pcm(id).exists(), "Import created a canonical cache for direct PCM.");
            JSONObject plan = plan(source);
            var tracks = plan.getJSONArray("sources");
            storage.withRenderSources(java.util.Collections.singletonList(id), () -> Unit.INSTANCE, resolved -> {
                var pcm = resolved.get(id);
                require(pcm.getFile().equals(storage.original(id)), "Direct PCM does not use the owned original.");
                try {
                    pcm.putInto(tracks.getJSONObject(0));
                } catch (org.json.JSONException failure) {
                    throw new IllegalStateException(failure);
                }
                audio.render(plan, 777, 20321, true, output, -1, null, null, fraction -> Unit.INSTANCE);
                return Unit.INSTANCE;
            });
            require(Arrays.equals(expected, Files.readAllBytes(output.toPath())),
                "Reading the original PCM page differs from the host C++ reference.");
        } finally {
            storage.remove(id);
        }
    }

    private void testEviction(TapeCutStorage storage) throws Exception {
        final long mib = 1024 * 1024;
        String older = java.util.UUID.randomUUID().toString();
        String pinned = java.util.UUID.randomUUID().toString();
        String newer = java.util.UUID.randomUUID().toString();
        File oldest = storage.pcm(older);
        File kept = storage.pcm(pinned);
        File newest = storage.pcm(newer);
        long ago = System.currentTimeMillis() - 60_000;
        try {
            try (var file = new RandomAccessFile(oldest, "rw")) { file.setLength(300 * mib); }
            try (var file = new RandomAccessFile(kept, "rw")) { file.setLength(160 * mib); }
            try (var file = new RandomAccessFile(newest, "rw")) { file.setLength(70 * mib); }
            require(oldest.setLastModified(ago) && kept.setLastModified(ago - 5000) &&
                newest.setLastModified(ago + 5000), "Could not set fixture cache recency.");
            try (var lease = storage.retainRenderSources(java.util.Collections.singletonList(pinned))) {
                storage.withRenderSources(java.util.Collections.emptyList(), () -> Unit.INSTANCE, resolved -> Unit.INSTANCE);
                require(!oldest.exists() && kept.isFile() && newest.isFile(),
                    "Cache pressure did not remove the oldest unpinned cache.");
                storage.clearCache();
                require(kept.isFile() && !newest.exists(), "Clear cache interrupted a native source lease.");
            }
            require(!kept.exists(), "Deferred eviction did not run after the native lease was released.");
        } finally {
            storage.remove(older);
            storage.remove(pinned);
            storage.remove(newer);
        }
    }

    private String benchmarkLong(TapeCutStorage storage, TapeCutAudio audio, File folder) throws Exception {
        int frames = 25 * 60 * 48_000;
        int boundary = frames - 96_000;
        File source = new File(folder, "long sparse fixture.wav");
        File baseline = new File(folder, "whole-source baseline.f32");
        File render = new File(folder, "late.wav");
        writeSparseStereo(source, frames, boundary);
        String id = java.util.UUID.randomUUID().toString();
        try {
            long directStart = SystemClock.elapsedRealtime();
            try (InputStream input = new java.io.FileInputStream(source)) {
                storage.store(input, "Long source.wav", "audio/wav", id, 0);
            }
            long directMs = SystemClock.elapsedRealtime() - directStart;
            require(!storage.pcm(id).exists(), "Long import staged full stereo float PCM.");
            JSONObject plan = plan(source);
            var clips = new JSONArray().put(clip("first", 0, boundary - 512, boundary + 535, 1, 0, 0));
            plan.put("clips", clips);
            storage.withRenderSources(java.util.Collections.singletonList(id), () -> Unit.INSTANCE, sources -> {
                var pcm = sources.get(id);
                require(pcm.getFrames() == frames, "Long PCM source lost its exact extent.");
                try (var reader = pcm.open()) {
                    float[] samples = new float[8];
                    reader.read(boundary - 2, 4, samples);
                    require(samples[2] == 0.25f && samples[3] == -0.25f &&
                        samples[4] == 0.5f && samples[5] == -0.5f,
                        "The late PCM page boundary moved the synthetic impulses.");
                    pcm.putInto(plan.getJSONArray("sources").getJSONObject(0));
                    audio.render(plan, 0, 1047, false, render, -1, null, null, progress -> Unit.INSTANCE);
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
                return Unit.INSTANCE;
            });
            require(render.length() == 44 + 1047 * 4, "Late range render lost an exact frame.");
            require(readPeak(render) >= 9829, "Late range render did not contain the real waveform.");
            long baselineStart = SystemClock.elapsedRealtime();
            require(audio.prepare(source, baseline, 0).getFrames() == frames, "Whole-source baseline extent differs.");
            long baselineMs = SystemClock.elapsedRealtime() - baselineStart;
            require(baseline.length() == frames * 8L, "Whole-source baseline has the wrong byte size.");
            return "25-minute stereo PCM16 benchmark: owned WAV " + source.length() + " B, direct cache "
                + storage.pcm(id).length() + " B, full stereo float baseline " + baseline.length()
                + " B. Direct import copy + peaks " + directMs + " ms; full PCM preparation alone " + baselineMs
                + " ms. Late exact render across a 96,000-frame page boundary passed.";
        } finally {
            storage.remove(id);
        }
    }

    private static void writeSparseStereo(File path, int frames, int impulse) throws Exception {
        ByteBuffer header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        header.putInt(0x46464952).putInt(36 + frames * 4).putInt(0x45564157);
        header.putInt(0x20746d66).putInt(16).putShort((short) 1).putShort((short) 2)
            .putInt(48_000).putInt(192_000).putShort((short) 4).putShort((short) 16);
        header.putInt(0x61746164).putInt(frames * 4);
        try (var output = new RandomAccessFile(path, "rw")) {
            output.write(header.array());
            output.setLength(44L + frames * 4L);
            output.seek(44L + (impulse - 1L) * 4L);
            output.writeShort(Short.reverseBytes((short) 8192));
            output.writeShort(Short.reverseBytes((short) -8192));
            output.writeShort(Short.reverseBytes((short) 16384));
            output.writeShort(Short.reverseBytes((short) -16384));
        }
    }

    private static File directory(File parent, String name) {
        File file = new File(parent, name);
        require(file.isDirectory() || file.mkdirs(), "Could not create fixture storage.");
        return file;
    }

    private static void deleteTree(File path) {
        File[] children = path.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        path.delete();
    }

    private void testImportBatch(TapeCutStorage storage, File valid) throws Exception {
        var jobs = new ImportJobs();
        var run = jobs.begin("audio-fixture");
        var items = run.install(4);
        var staged = new java.util.ArrayList<String>();
        var reported = new java.util.HashSet<String>();
        try {
            for (int index = 0; index < items.size(); index++) {
                int fixtureIndex = index;
                var item = items.get(index);
                String id = java.util.UUID.randomUUID().toString();
                staged.add(id);
                run.name(item, "fixture item " + index);
                try (InputStream input = index == 1
                        ? new java.io.ByteArrayInputStream(new byte[]{1, 2, 3}) : new java.io.FileInputStream(valid)) {
                    storage.store(input, valid.getName(), "audio/wav", id, null, valid.length(), () -> {
                        run.check(item);
                        return Unit.INSTANCE;
                    }, (stage, progress) -> {
                        run.update(item, stage, progress);
                        if (fixtureIndex == 0) reported.add(stage);
                        if ((fixtureIndex == 2 && stage.equals("Copying") && progress != null) ||
                            (fixtureIndex == 3 && stage.equals("Preparing preview"))) {
                            run.cancel(item.getToken());
                        }
                        return Unit.INSTANCE;
                    });
                    require(index == 0 && run.complete(item), "A malformed/cancelled fixture was saved.");
                } catch (Exception expected) {
                    require(index != 0, "The valid item failed: " + expected);
                    run.fail(item, "fixture error");
                }
            }
            run.finish();
            var snapshot = run.snapshot();
            var states = snapshot.getJSONArray("items");
            require("Partial".equals(snapshot.getString("stage")) && states.length() == 4, "Import batch summary is invalid.");
            require("Ready".equals(states.getJSONObject(0).getString("stage")) &&
                    "Failed".equals(states.getJSONObject(1).getString("stage")) &&
                    "Cancelled".equals(states.getJSONObject(2).getString("stage")) &&
                    "Cancelled".equals(states.getJSONObject(3).getString("stage")), "Import item stages are incorrect.");
            require(reported.containsAll(java.util.Set.of("Copying", "Reading audio", "Preparing preview")),
                "A successful import skipped an observable stage.");
            require(storage.original(staged.get(0)).isFile() && storage.pcm(staged.get(0)).isFile(),
                "A failed peer invalidated the successful item.");
            for (int index = 1; index < staged.size(); index++) {
                String id = staged.get(index);
                require(!storage.original(id).exists() && !storage.pcm(id).exists(),
                    "Failed or cancelled import left committed files.");
            }
        } finally {
            staged.forEach(storage::remove);
        }
    }

    private void copyAsset(String name, File destination) throws Exception {
        try (InputStream input = getContext().getAssets().open(name);
                FileOutputStream output = new FileOutputStream(destination)) {
            byte[] buffer = new byte[16 * 1024];
            for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
        }
    }

    private static void bringTapeCutForward(Context context) {
        var intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        require(intent != null, "TapeCut has no launcher activity.");
        intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
        SystemClock.sleep(650);
    }

    private static JSONObject plan(File pcm) throws Exception {
        return new JSONObject()
            .put("masterGain", 0.8)
            .put("sources", new JSONArray().put(new JSONObject().put("id", "test").put("pcmPath", pcm.toString())))
            .put("tracks", new JSONArray()
                .put(new JSONObject().put("id", "first").put("gain", 0.75))
                .put(new JSONObject().put("id", "second").put("gain", 0.625))
                .put(new JSONObject().put("id", "muted").put("gain", 1).put("mute", true)))
            .put("clips", new JSONArray()
                .put(clip("first", 0, 320, 35_320, 0.6, 220, 300))
                .put(clip("second", 1500, 187, 34_187, 0.8, 170, 430))
                .put(clip("muted", 0, 505, 25_505, 1, 0, 0)));
    }

    private static JSONObject clip(String track, long start, long in, long out, double gain, int fadeIn, int fadeOut)
        throws Exception {
        return new JSONObject().put("trackId", track).put("sourceId", "test").put("start", start)
            .put("inFrame", in).put("outFrame", out).put("gain", gain).put("fadeIn", fadeIn).put("fadeOut", fadeOut);
    }

    private static void writeSignal(File path) throws Exception {
        int sampleRate = 44_100;
        ByteBuffer bytes = ByteBuffer.allocate(44 + sampleRate * 2).order(ByteOrder.LITTLE_ENDIAN);
        bytes.putInt(0x46464952).putInt(36 + sampleRate * 2).putInt(0x45564157);
        bytes.putInt(0x20746d66).putInt(16).putShort((short) 1).putShort((short) 1)
            .putInt(sampleRate).putInt(sampleRate * 2).putShort((short) 2).putShort((short) 16);
        bytes.putInt(0x61746164).putInt(sampleRate * 2);
        for (int i = 0; i < sampleRate; i++) bytes.putShort((short) (12_000 * Math.sin(i * 2 * Math.PI * 731 / sampleRate)));
        try (FileOutputStream output = new FileOutputStream(path)) {
            output.write(bytes.array());
        }
    }

    private static float firstNonzeroStereo(File path) throws Exception {
        try (RandomAccessFile input = new RandomAccessFile(path, "r")) {
            input.seek(8L * 127);
            float left = Float.intBitsToFloat(Integer.reverseBytes(input.readInt()));
            float right = Float.intBitsToFloat(Integer.reverseBytes(input.readInt()));
            require(left == right, "Mono content was not distributed equally.");
            return left;
        }
    }

    private static int readPeak(File path) throws Exception {
        int peak = 0;
        try (RandomAccessFile input = new RandomAccessFile(path, "r")) {
            input.seek(44);
            while (input.getFilePointer() < input.length()) {
                int sample = Short.reverseBytes(input.readShort());
                peak = Math.max(peak, Math.abs(sample));
            }
        }
        return peak;
    }

    private static void require(boolean condition, String failure) {
        if (!condition) throw new AssertionError(failure);
    }
}
