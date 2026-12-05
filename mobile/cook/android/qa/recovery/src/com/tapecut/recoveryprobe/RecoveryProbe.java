package com.tapecut.recoveryprobe;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.KeyguardManager;
import android.app.Instrumentation;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.database.sqlite.SQLiteDatabase;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.Process;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class RecoveryProbe extends Instrumentation {
    private Context isolated;
    private Object module;
    private Class<?> promiseClass;
    private Method execute;
    private String phase;
    private int playbackSeconds;

    @Override public void onCreate(Bundle args) {
        phase = args.getString("phase", "storage");
        playbackSeconds = Integer.parseInt(args.getString("seconds", "0"));
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            setup();
            switch (phase) {
                case "prepare": cleanup(); break;
                case "storage": storage(); break;
                case "relink": relink(); break;
                case "reclaim-seed": reclaimSeed(); break;
                case "reclaim-held": reclaimHeld(); break;
                case "reclaim-corrupt": reclaimCorrupt(); break;
                case "reclaim-finish": reclaimFinish(); break;
                case "demo": demo(); break;
                case "waveform": waveform(); break;
                case "playback": playback(); break;
                case "stress": stress(); break;
                case "vbr": vbr(); break;
                case "audio-review": audioReview(); break;
                case "concurrency": concurrency(); break;
                case "remote": remote(); break;
                case "cleanup": cleanup(); break;
                case "crash-wav": crash(false); break;
                case "resume-wav": resume(false); break;
                case "crash-mp3": crash(true); break;
                case "resume-mp3": resume(true); break;
                default: throw new IllegalArgumentException(phase);
            }
            result.putString("stream", "\nPASS " + phase + "\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("stream", "\nFAIL " + phase + "\n" + android.util.Log.getStackTraceString(error));
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void setup() throws Exception {
        isolated = new ContextWrapper(getTargetContext().createDeviceProtectedStorageContext()) {
            @Override public Context getApplicationContext() { return this; }
        };
        ClassLoader loader = getTargetContext().getClassLoader();
        Class<?> reactContext = loader.loadClass("com.facebook.react.bridge.ReactApplicationContext");
        Class<?> bridgeContext = loader.loadClass("com.facebook.react.bridge.BridgeReactContext");
        Class<?> moduleClass = loader.loadClass("com.tapecut.TapeCutModule");
        promiseClass = loader.loadClass("com.facebook.react.bridge.Promise");
        Object context = bridgeContext.getConstructor(Context.class).newInstance(isolated);
        module = moduleClass.getConstructor(reactContext).newInstance(context);
        execute = moduleClass.getMethod("execute", String.class, String.class, promiseClass);
    }

    private CompletableFuture<String> run(String action, JSONObject request) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        Object promise = Proxy.newProxyInstance(promiseClass.getClassLoader(), new Class<?>[]{promiseClass},
            (proxy, method, args) -> {
                if (method.getName().equals("resolve")) result.complete((String) args[0]);
                else if (method.getName().equals("reject")) {
                    result.completeExceptionally(new RuntimeException(java.util.Arrays.toString(args)));
                }
                return null;
            });
        execute.invoke(module, action, request.toString(), promise);
        return result;
    }

    private String call(String action, JSONObject request) throws Exception {
        return run(action, request).get(40, TimeUnit.SECONDS);
    }

    private void storage() throws Exception {
        isolated.deleteDatabase("tapecut-editor.db");
        StringBuilder snapshot = new StringBuilder();
        for (int i = 0; i < 200000; i++) snapshot.append("long snapshot 🚉");
        String body = snapshot.toString();
        JSONObject first = new JSONObject().put("version", 1).put("projects", new JSONArray()).put("marker", body);
        JSONObject second = new JSONObject().put("version", 1).put("projects", new JSONArray()).put("marker", "latest");
        JSONObject third = new JSONObject().put("version", 1).put("projects", new JSONArray()).put("marker", "post-recovery");
        call("save", new JSONObject().put("state", first));
        call("save", new JSONObject().put("state", second));
        check("latest".equals(new JSONObject(call("load", new JSONObject())).getString("marker")), "Current snapshot did not commit");
        corrupt("tapecut-editor.db");
        JSONObject recovered = new JSONObject(call("load", new JSONObject()));
        check(body.equals(recovered.getString("marker")), "Digest failure did not roll back a multi-megabyte UTF-8 snapshot");
        check(recovered.getBoolean("recoveredSave"), "Digest fallback did not mark restored state");
        call("save", new JSONObject().put("state", third));
        check("post-recovery".equals(new JSONObject(call("load", new JSONObject())).getString("marker")), "Write after recovery failed");
        corrupt("tapecut-editor.db");
        check(body.equals(new JSONObject(call("load", new JSONObject())).getString("marker")), "A second write replaced previous-good with corrupt bytes");
        // JS can reject semantically invalid, checksum-valid metadata and request the older state.
        JSONObject malformedProject = new JSONObject().put("version", 1)
            .put("projects", new JSONArray().put(new JSONObject()));
        call("save", new JSONObject().put("state", malformedProject));
        JSONObject previous = new JSONObject(call("loadPrevious", new JSONObject()));
        check(body.equals(previous.getString("marker")), "Previous bridge snapshot read failed");
        previous.put("marker", "resaved from previous");
        call("save", new JSONObject().put("state", previous));
        JSONObject resaved = new JSONObject(call("load", new JSONObject()));
        check(!resaved.has("recoveredSave") && "resaved from previous".equals(resaved.getString("marker")),
            "Recovered flag leaked into persisted state");
        check(body.equals(new JSONObject(call("loadPrevious", new JSONObject())).getString("marker")),
            "Checksum-valid invalid project displaced the last verified snapshot");
        print("SQLite checksum fallback and explicit prior snapshot preserved verified state, including large UTF-8 data");
    }

    private void corrupt(String name) {
        try (SQLiteDatabase external = SQLiteDatabase.openDatabase(
            isolated.getDatabasePath(name).getPath(), null, SQLiteDatabase.OPEN_READWRITE
        )) {
            external.execSQL("UPDATE snapshot_chunks SET content=X'00' WHERE slot=0 AND ordinal=0");
        }
    }

    private void relink() throws Exception {
        JSONObject source = new JSONArray(call("demo", new JSONObject())).getJSONObject(0);
        String id = source.getString("id");
        File directory = new File(isolated.getFilesDir(), "originals/" + id);
        File original = new File(directory, "original");
        File metadata = new File(directory, "source.json");
        byte[] bytes = Files.readAllBytes(original.toPath());
        String digest = source.getString("sha256");
        JSONObject state = new JSONObject().put("version", 1)
            .put("projects", new JSONArray().put(project(source, 8)));
        call("save", new JSONObject().put("state", state));
        check(!missing(id), "Fresh source incorrectly marked missing");

        Method getStorage = module.getClass().getDeclaredMethod("getStorage");
        getStorage.setAccessible(true);
        Object storage = getStorage.invoke(module);
        Class<?> recoveryClass = module.getClass().getClassLoader().loadClass("com.tapecut.storage.SourceRecovery");
        Object recovery = recoveryClass.getConstructor(Context.class, storage.getClass()).newInstance(isolated, storage);
        Method restore = recoveryClass.getMethod("relink", String.class, InputStream.class);

        check(original.delete() && missing(id), "Missing original was not detected");
        expectMismatch(restore, recovery, id, java.util.Arrays.copyOf(bytes, bytes.length + 1));
        byte[] changed = bytes.clone();
        changed[changed.length - 1] ^= 1;
        expectMismatch(restore, recovery, id, changed);
        check(!original.exists() && missing(id), "Rejected selection modified source files");
        restore.invoke(recovery, id, new ByteArrayInputStream(bytes));
        check(!missing(id) && digest.equals(digest(original)), "Private receipt relink did not restore original bytes");

        check(metadata.delete() && missing(id), "Missing asset metadata was not detected");
        check(original.delete(), "Could not simulate full asset loss");
        restore.invoke(recovery, id, new ByteArrayInputStream(bytes));
        check(!missing(id) && metadata.isFile() && digest.equals(digest(original)),
            "Verified library receipt could not restore both metadata and original");
        check(call("load", new JSONObject()).contains(id), "Relink changed project source identity");
        print("Missing source and metadata detected, wrong size and wrong digest rejected, same source ID restored");
    }

    private boolean missing(String id) throws Exception {
        JSONObject receipt = new JSONObject(call("sourceStatus",
            new JSONObject().put("sourceIds", new JSONArray().put(id))));
        return receipt.getJSONArray("missing").length() == 1;
    }

    private void expectMismatch(Method restore, Object recovery, String id, byte[] bytes) throws Exception {
        try {
            restore.invoke(recovery, id, new ByteArrayInputStream(bytes));
            throw new AssertionError("Unsafe source replacement succeeded");
        } catch (InvocationTargetException failure) {
            check(failure.getCause().getMessage().contains("does not match"), "Missing actionable relink failure");
        }
    }

    private File fixture(boolean mp3) {
        return new File(isolated.getFilesDir(), mp3 ? "recovery_mp3.json" : "recovery_wav.json");
    }

    private JSONObject project(JSONObject source, int seconds) throws Exception {
        JSONObject track = new JSONObject().put("id", "track-a").put("name", "Track A").put("gain", 1).put("mute", false).put("solo", false);
        JSONArray clips = new JSONArray();
        final long frames = 48000L * 8;
        for (int i = 0; i < seconds / 8; i++) {
            clips.put(new JSONObject().put("id", "probe-clip-" + i).put("sourceId", source.getString("id"))
                .put("trackId", "track-a").put("start", i * frames).put("inFrame", 0).put("outFrame", frames)
                .put("gain", 1).put("fadeIn", 96).put("fadeOut", 96));
        }
        return new JSONObject().put("id", "recovery-probe").put("name", "Recovery probe").put("revision", 1).put("masterGain", 1)
            .put("tracks", new JSONArray().put(track)).put("sources", new JSONArray().put(source)).put("clips", clips);
    }

    private void crash(boolean mp3) throws Exception {
        int seconds = mp3 ? 120 : 240;
        JSONArray demo = new JSONArray(call("demo", new JSONObject()));
        JSONObject request = new JSONObject().put("jobId", mp3 ? "mp3-crash" : "wav-crash")
            .put("project", project(demo.getJSONObject(0), seconds)).put("scope", "project").put("name", mp3 ? "MP3 Recover" : "WAV Recover")
            .put("start", 0).put("end", seconds * 48000L).put("format", mp3 ? "mp3" : "wav").put("kbps", 192)
            .put("normalize", true);
        Files.write(fixture(mp3).toPath(), request.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        CompletableFuture<String> render = run("render", request);
        File jobs = new File(isolated.getFilesDir(), "render-jobs");
        long deadline = android.os.SystemClock.elapsedRealtime() + 25000;
        while (android.os.SystemClock.elapsedRealtime() < deadline && !render.isDone()) {
            File[] folders = jobs.listFiles(File::isDirectory);
            if (folders != null) for (File folder: folders) {
                File partial = new File(folder, mp3 ? "mix.mp3.part" : "mix.checkpoint.pcm.part");
                if (partial.length() >= (mp3 ? 32768 : 1200000)) {
                    long bytes = partial.length();
                    print("Killing target process at " + bytes + " bytes into " + partial.getName());
                    Process.killProcess(Process.myPid());
                    return;
                }
            }
            Thread.sleep(2);
        }
        throw new AssertionError("Could not interrupt live writer; receipt " + (render.isDone() ? render.get() : "pending"));
    }

    private void resume(boolean mp3) throws Exception {
        JSONObject request = new JSONObject(new String(Files.readAllBytes(fixture(mp3).toPath()), java.nio.charset.StandardCharsets.UTF_8));
        JSONObject inspect = new JSONObject(call("job", request));
        check("interrupted".equals(inspect.getString("stage")), "Unexpected job state: " + inspect);
        check(inspect.getBoolean("canResumeWav") && inspect.getLong("completedFrames") > 0, "No WAV checkpoint: " + inspect);
        check(inspect.getBoolean("encodingRestarts") == mp3, "Incorrect interrupted phase: " + inspect);
        print("Recovered checkpoint: " + inspect);
        request.put("jobId", mp3 ? "mp3-corrected-id" : "wav-corrected-id");
        JSONObject recovered = new JSONObject(call("render", request));
        request.put("jobId", mp3 ? "mp3-fresh-id" : "wav-fresh-id").put("name", mp3 ? "MP3 Fresh" : "WAV Fresh");
        JSONObject fresh = new JSONObject(call("render", request));
        check(recovered.getLong("bytes") == fresh.getLong("bytes"), "Resumed output size changed");
        String actual = digest(new File(recovered.getString("path")));
        check(actual.equals(digest(new File(fresh.getString("path")))), "Resumed output has different bytes from uninterrupted render");
        print("Resumed output uses new job ID and matches fresh " + recovered.getLong("bytes") + "-byte export. SHA-256 " + actual);
    }

    private void reclaimSeed() throws Exception {
        // Use a new snapshot sequence in the isolated fixture, separate from the relink scenario.
        isolated.deleteDatabase("tapecut-editor.db");
        JSONObject assets = new JSONObject();
        JSONArray first = new JSONArray(call("demo", new JSONObject()));
        JSONArray second = new JSONArray(call("demo", new JSONObject()));
        assets.put("removed", first.getJSONObject(0)).put("shared", first.getJSONObject(1))
            .put("history", first.getJSONObject(2)).put("pending", second.getJSONObject(0))
            .put("incoming", second.getJSONObject(1)).put("unknown", second.getJSONObject(2));
        Files.write(reclaimFixture().toPath(), assets.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        JSONObject shared = reclaimProject("shared-copy", assets.getJSONObject("shared"));
        JSONObject history = reclaimProject("history-copy", assets.getJSONObject("history"));
        JSONObject erased = reclaimProject("trashed", assets.getJSONObject("removed")).put("trashedAt", 1);
        JSONArray erasedSources = erased.getJSONArray("sources");
        for (String key : new String[]{"shared", "history", "pending", "incoming"}) {
            erasedSources.put(assets.getJSONObject(key));
        }
        JSONObject pending = new JSONObject().put("scope", "selection").put("start", 0).put("end", 48000)
            .put("sourceId", assets.getJSONObject("pending").getString("id"))
            .put("project", reclaimProject("pending-only", assets.getJSONObject("pending")));
        reclaimSave(new JSONArray().put(erased).put(shared), JSONObject.NULL);
        reclaimSave(new JSONArray().put(shared).put(history), pending);
        reclaimSave(new JSONArray().put(shared), pending);

        File inbox = reclaimInbox();
        check(inbox.mkdirs(), "Could not create prepared inbox receipt");
        Files.write(new File(inbox, "incoming.json").toPath(), new byte[]{'{','}'});
        JSONObject receipt = new JSONObject().put("result", new JSONArray().put(assets.getJSONObject("incoming")));
        Files.write(new File(inbox, "prepared.json").toPath(), receipt.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        call("load", new JSONObject());
        for (String key : new String[]{"removed", "shared", "history", "pending", "incoming", "unknown"}) {
            check(reclaimOriginal(assets, key).isFile(), "Source was deleted in the process that removed it: " + key);
        }
        print("Removed IDs recorded while all files remain available to in-memory undo");
    }

    private void reclaimHeld() throws Exception {
        JSONObject assets = reclaimAssets();
        call("load", new JSONObject());
        check(!reclaimOriginal(assets, "removed").exists(), "Unreferenced removed original survived cold launch");
        for (String key : new String[]{"shared", "history", "pending", "incoming", "unknown"}) {
            check(reclaimOriginal(assets, key).isFile(), "Protected source was reclaimed: " + key);
        }
        reclaimSave(new JSONArray(), JSONObject.NULL);
        reclaimSave(new JSONArray(), JSONObject.NULL);
        remove(reclaimInbox());
        File unexpected = new File(reclaimOriginal(assets, "incoming").getParentFile(), "keep.txt");
        Files.write(unexpected.toPath(), new byte[]{1, 2, 3});
        print("Cold launch reclaimed only the explicit deletion and preserved shared, previous, pending and inbox media");
    }

    private void reclaimCorrupt() throws Exception {
        JSONObject assets = reclaimAssets();
        try (SQLiteDatabase external = SQLiteDatabase.openDatabase(
            isolated.getDatabasePath("tapecut-editor.db").getPath(), null, SQLiteDatabase.OPEN_READWRITE
        )) {
            external.execSQL("UPDATE snapshot_chunks SET content=X'00' WHERE slot=1 AND ordinal=0");
        }
        call("load", new JSONObject());
        for (String key : new String[]{"shared", "history", "pending", "incoming", "unknown"}) {
            check(reclaimOriginal(assets, key).isFile(), "Corrupt previous snapshot did not block reclamation: " + key);
        }
        reclaimSave(new JSONArray(), JSONObject.NULL);
        print("A corrupt previous snapshot suppressed cleanup even with a valid current snapshot");
    }

    private void reclaimFinish() throws Exception {
        JSONObject assets = reclaimAssets();
        call("load", new JSONObject());
        for (String key : new String[]{"shared", "history", "pending"}) {
            check(!reclaimOriginal(assets, key).exists(), "Source remained after all protections expired: " + key);
        }
        check(reclaimOriginal(assets, "unknown").exists(), "Untracked asset was deleted");
        File protectedOriginal = reclaimOriginal(assets, "incoming");
        check(protectedOriginal.exists() && new File(protectedOriginal.getParentFile(), "keep.txt").isFile(),
            "Unexpected file or its source directory was deleted");
        print("Subsequent cold launch removed released sources and preserved unknown files");
    }

    private JSONObject reclaimProject(String id, JSONObject source) throws Exception {
        return project(source, 0).put("id", id);
    }

    private void reclaimSave(JSONArray projects, Object pending) throws Exception {
        JSONObject state = new JSONObject().put("version", 1).put("projects", projects).put("pendingExport", pending);
        call("save", new JSONObject().put("state", state));
    }

    private JSONObject reclaimAssets() throws Exception {
        return new JSONObject(new String(Files.readAllBytes(reclaimFixture().toPath()), java.nio.charset.StandardCharsets.UTF_8));
    }

    private File reclaimFixture() {
        return new File(isolated.getFilesDir(), "reclaim-fixture.json");
    }

    private File reclaimInbox() {
        return new File(isolated.getFilesDir(), "inbox/reclaim-probe");
    }

    private File reclaimOriginal(JSONObject assets, String key) throws Exception {
        return new File(isolated.getFilesDir(), "originals/" + assets.getJSONObject(key).getString("id") + "/original");
    }

    private void audioReview() throws Exception {
        Activity editor = startActivitySync(new Intent(Intent.ACTION_MAIN)
            .setClassName(getTargetContext().getPackageName(), "com.tapecut.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            module.getClass().getMethod("onHostResume").invoke(module);
            Method property = module.getClass().getDeclaredMethod("getStorage");
            property.setAccessible(true);
            Object storage = property.invoke(module);
            JSONObject source;
            try (InputStream input = getContext().getAssets().open("cold.m4a")) {
                source = (JSONObject) storage.getClass().getMethod("store", InputStream.class, String.class, String.class)
                    .invoke(storage, input, "Cold test.m4a", "audio/mp4");
            }
            check("aac-seek".equals(source.optString("previewAccess")), "Fixture must exercise AAC page preparation");
            JSONObject simple = project(source, 8);
            JSONObject crowded = new JSONObject(simple.toString());
            JSONArray voices = new JSONArray();
            for (int i = 0; i < 32; i++) {
                long offset = i * 3L * 48000;
                voices.put(new JSONObject(simple.getJSONArray("clips").getJSONObject(0).toString())
                    .put("id", "cold-" + i).put("inFrame", offset).put("outFrame", offset + 96000));
            }
            crowded.put("clips", voices);
            for (int attempt = 0; attempt < 3; attempt++) {
                call("play", new JSONObject().put("project", crowded).put("fromFrame", 0));
                Thread.sleep(25);
                long start = android.os.SystemClock.elapsedRealtime();
                call("stop", new JSONObject());
                call("play", new JSONObject().put("project", simple).put("fromFrame", 0));
                waitFor("new sound after cancelling cold AAC voices", () -> {
                    JSONObject t = transport();
                    return t.getBoolean("playing") && t.getLong("frame") > 4800 && t.optDouble("peak") > .02;
                });
                long elapsed = android.os.SystemClock.elapsedRealtime() - start;
                print("Cancelled cold 32-window AAC then advanced single voice: " + elapsed + " ms");
                check(elapsed < 2000, "New playback waited too long behind cancelled decode");
                call("stop", new JSONObject());
            }
            call("play", new JSONObject().put("project", simple).put("fromFrame", 0));
            waitFor("audible revision 1", () -> {
                JSONObject t = transport();
                return t.optInt("projectRevision") == 1 && t.optJSONObject("trackPeaks") != null
                    && t.getJSONObject("trackPeaks").optDouble("track-a", 0) > .02;
            });
            JSONObject edit = new JSONObject(simple.toString()).put("revision", 2);
            edit.getJSONArray("tracks").getJSONObject(0).put("mute", true);
            call("updatePlan", new JSONObject().put("project", edit));
            waitFor("presented muted revision 2", () -> {
                JSONObject t = transport();
                double peak = t.getJSONObject("trackPeaks").optDouble("track-a", 0);
                if (t.optInt("projectRevision") == 1) {
                    check(peak > .02, "Mute meter reached the UI before the muted revision");
                    return false;
                }
                check(t.optInt("projectRevision") == 2 && peak == 0, "Wrong track peak at presented muted revision");
                return true;
            });
            print("Presented revision and track meter agreed across committed mute");
        } finally {
            call("stop", new JSONObject());
            runOnMainSync(editor::finish);
        }
    }

    private void vbr() throws Exception {
        Method property = module.getClass().getDeclaredMethod("getStorage");
        property.setAccessible(true);
        Object storage = property.invoke(module);
        JSONObject source;
        try (InputStream input = getContext().getAssets().open("impulse.mp3")) {
            source = (JSONObject) storage.getClass().getMethod("store", InputStream.class, String.class, String.class)
                .invoke(storage, input, "Impulse.mp3", "audio/mpeg");
        }
        int frames = source.getInt("frames");
        File pcm = (File) storage.getClass().getMethod("ensurePcm", String.class).invoke(storage, source.getString("id"));
        byte[] data = Files.readAllBytes(pcm.toPath());
        java.nio.FloatBuffer samples = java.nio.ByteBuffer.wrap(data).order(java.nio.ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        boolean aligned = frames == 144000;
        print("VBR MP3 project frames=" + frames);
        for (int expected : new int[]{4800, 72000, 143520}) {
            int location = -1;
            float amplitude = 0;
            for (int f = Math.max(0, expected - 2000); f < Math.min(frames, expected + 2000); ++f) {
                float value = Math.abs(samples.get(f * 2));
                if (value > amplitude) { location = f; amplitude = value; }
            }
            print("MP3 impulse target=" + expected + " actual=" + location + " peak=" + amplitude);
            aligned &= Math.abs(expected - location) <= 1 && amplitude > .1f;
        }
        check(aligned, "VBR MP3 timebase or encoder priming differs from the shared fixture");
        int framesToEncode = 31871;
        for (int kbps : new int[]{128, 192, 256, 320}) {
            String job = "odd-range-" + kbps;
            JSONObject request = new JSONObject().put("project", new JSONObject().put("revision", 1))
                .put("scope", "selection").put("sourceId", source.getString("id")).put("start", 959)
                .put("end", 959 + framesToEncode).put("format", "mp3").put("kbps", kbps)
                .put("normalize", false).put("jobId", job).put("name", job);
            JSONObject output = new JSONObject(call("render", request));
            JSONObject disk = new JSONObject(call("job", new JSONObject().put("jobId", job)));
            check("complete".equals(disk.getString("stage"))
                && disk.getJSONObject("result").getString("path").equals(output.getString("path")),
                "Completed MP3 was not reusable");
            try (InputStream encoded = Files.newInputStream(new File(output.getString("path")).toPath())) {
                JSONObject reimport = (JSONObject) storage.getClass().getMethod("store", InputStream.class, String.class, String.class)
                    .invoke(storage, encoded, job + ".mp3", "audio/mpeg");
                print(kbps + " kbps encoder bytes=" + output.getLong("bytes") + " gapless project frames="
                    + reimport.getLong("frames") + " reused=true");
                check(reimport.getLong("frames") == framesToEncode, "MP3 encoder round trip changed frame count");
            }
        }
    }

    private JSONObject loadStudy(String name) throws Exception {
        Method getPortable = module.getClass().getDeclaredMethod("getPortable");
        getPortable.setAccessible(true);
        Object portable = getPortable.invoke(module);
        try (InputStream input = getContext().getAssets().open(name + ".tapecut")) {
            return (JSONObject) portable.getClass().getMethod("importBundle", InputStream.class).invoke(portable, input);
        }
    }

    private static int processPssKiB() {
        android.os.Debug.MemoryInfo usage = new android.os.Debug.MemoryInfo();
        android.os.Debug.getMemoryInfo(usage);
        return usage.getTotalPss();
    }

    private void stress() throws Exception {
        Activity editor = startActivitySync(new Intent(Intent.ACTION_MAIN)
            .setClassName(getTargetContext().getPackageName(), "com.tapecut.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            module.getClass().getMethod("onHostResume").invoke(module);
            int before = processPssKiB();
            long started = android.os.SystemClock.elapsedRealtime();
            JSONObject project = loadStudy("stress");
            check(project.getJSONArray("tracks").length() == 8 && project.getJSONArray("clips").length() == 128,
                "Stress project lost tracks or clips");
            check(project.getJSONArray("sources").getJSONObject(0).getLong("frames") == 3600L * 48000,
                "Stress source duration changed");
            print("Import ms=" + (android.os.SystemClock.elapsedRealtime() - started) + " PSS before/after KiB="
                + before + "/" + processPssKiB());
            int start = 597 * 48000, end = 600 * 48000;
            JSONObject request = new JSONObject().put("project", project).put("scope", "project").put("start", start)
                .put("end", end).put("format", "wav").put("normalize", false).put("jobId", "stress-study")
                .put("name", "Stress study three seconds");
            started = android.os.SystemClock.elapsedRealtime();
            JSONObject artifact = new JSONObject(call("render", request));
            byte[] wave = Files.readAllBytes(new File(artifact.getString("path")).toPath());
            check(wave.length == 44 + (end - start) * 4, "Unexpected output extent");
            java.nio.ByteBuffer pcm = java.nio.ByteBuffer.wrap(wave).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            double maxError = 0;
            for (int f = 480; f < end - start - 480; f++) {
                // All 32 voices align in phase and use a track gain of 0.025.
                double expected = (((start + f) % 128) - 64) * 128 * 0.8 * 32767 / 32768;
                for (int ch = 0; ch < 2; ch++) {
                    maxError = Math.max(maxError, Math.abs(pcm.getShort(44 + f * 4 + ch * 2) - expected));
                }
            }
            print("Render ms=" + (android.os.SystemClock.elapsedRealtime() - started) + " frames=" + (end - start)
                + " voices=32 maxInteriorErrorLsb=" + maxError);
            check(maxError < 1.51, "Rendered signal differs from all 32 summed voices");
            call("play", new JSONObject().put("project", project).put("fromFrame", 590 * 48000).put("loop", true));
            android.os.SystemClock.sleep(300);
            JSONObject first = new JSONObject(call("outputHealth", new JSONObject()));
            int maxPss = 0;
            for (int i = 0; i < 20; i++) {
                android.os.SystemClock.sleep(1000);
                check(new JSONObject(call("transport", new JSONObject())).getBoolean("playing"), "Stress playback stopped");
                maxPss = Math.max(maxPss, processPssKiB());
            }
            JSONObject last = new JSONObject(call("outputHealth", new JSONObject()));
            long written = last.getLong("framesWritten") - first.getLong("framesWritten");
            print("20s 32-voice playback backend=" + last.getString("backend") + " framesWritten=" + written
                + " initial/lastUnderruns=" + first.opt("underruns") + "/" + last.opt("underruns")
                + " maxSampledPssKiB=" + maxPss);
            check(written > 900000, "The stress output did not advance at playback speed");
        } finally {
            call("stop", new JSONObject());
            runOnMainSync(editor::finish);
        }
    }

    private void playback() throws Exception {
        check(playbackSeconds >= 5 && playbackSeconds <= 900, "Choose 5 to 900 seconds of playback");
        Activity editor = startActivitySync(new Intent(Intent.ACTION_MAIN)
            .setClassName(getTargetContext().getPackageName(), "com.tapecut.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            runOnMainSync(() -> editor.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
            module.getClass().getMethod("onHostResume").invoke(module);
            JSONObject project = loadStudy("standard");
            for (String format : new String[]{"wav", "mp3"}) {
                long start = android.os.SystemClock.elapsedRealtime();
                JSONObject request = new JSONObject().put("project", project).put("scope", "project").put("start", 0)
                    .put("end", 60 * 48000).put("format", format).put("normalize", true).put("kbps", 192)
                    .put("jobId", "speed-" + format).put("name", "Standard study");
                JSONObject artifact = new JSONObject(call("render", request));
                check(artifact.getJSONArray("peaks").length() == 128 && artifact.getDouble("appliedGain") > 0,
                    "Missing measured export summary");
                print("Standard " + format + " export ms=" + (android.os.SystemClock.elapsedRealtime() - start)
                    + " bytes=" + artifact.getLong("bytes"));
            }
            call("play", new JSONObject().put("project", project).put("fromFrame", 0).put("loop", true));
            android.os.SystemClock.sleep(2000);
            JSONObject initial = new JSONObject(call("outputHealth", new JSONObject()));
            long frames = initial.getLong("framesWritten");
            int pss = 0;
            boolean stereoSignal = false;
            long start = android.os.SystemClock.elapsedRealtime();
            for (int i = 0; i < playbackSeconds; i++) {
                android.os.SystemClock.sleep(1000);
                JSONObject transport = new JSONObject(call("transport", new JSONObject()));
                check(transport.getBoolean("playing"), "Playback stopped: " + transport);
                JSONArray peak = transport.getJSONArray("stereoPeak");
                if (peak.length() == 2 && Math.abs(peak.getDouble(0) - peak.getDouble(1)) > 0.00001) stereoSignal = true;
                if (i % 15 == 0) {
                    pss = Math.max(pss, processPssKiB());
                }
                if ((i + 1) % 60 == 0) {
                    JSONObject health = new JSONObject(call("outputHealth", new JSONObject()));
                    print("Playback checkpoint elapsedMs=" + (android.os.SystemClock.elapsedRealtime() - start)
                        + " framesWritten=" + (health.getLong("framesWritten") - frames)
                        + " underruns=" + health.opt("underruns") + " maxSampledPssKiB=" + pss);
                }
            }
            JSONObject last = new JSONObject(call("outputHealth", new JSONObject()));
            long elapsed = android.os.SystemClock.elapsedRealtime() - start;
            print("Playback elapsedMs=" + elapsed + " backend=" + last.getString("backend") +
                " framesWritten=" + (last.getLong("framesWritten") - frames) + " initialUnderruns=" +
                initial.opt("underruns") + " lastUnderruns=" + last.opt("underruns") + " maxSampledPssKiB=" + pss);
            check(last.getLong("framesWritten") > frames && stereoSignal, "Output never advanced with unequal stereo signal");
        } finally {
            call("stop", new JSONObject());
            runOnMainSync(editor::finish);
        }
    }

    private void demo() throws Exception {
        String[] expected = {"0 Lead Vocals.mp3", "1 Drums.mp3", "2 Bass.mp3", "3 Guitar.mp3", "4 Keyboard.mp3"};
        JSONArray sources = new JSONArray(call("demo", new JSONObject()));
        check(sources.length() == expected.length, "Incorrect number of demo stems");
        java.util.Set<String> ids = new java.util.HashSet<>();
        for (int i = 0; i < expected.length; i++) {
            JSONObject source = sources.getJSONObject(i);
            String id = source.getString("id");
            check(ids.add(id), "Duplicate demo source ID");
            File original = new File(isolated.getFilesDir(), "originals/" + id + "/original");
            check(expected[i].equals(source.getString("name")) && source.getLong("frames") == 64L * 48000
                && source.getInt("originalSampleRate") == 48000 && source.getInt("channels") == 2
                && "mp3-seek".equals(source.getString("previewAccess")), "Unexpected demo metadata: " + source);
            String sha = digest(original);
            check(original.length() == source.getLong("bytes") && sha.equals(source.getString("sha256")),
                "Stored demo bytes disagree with import receipt for " + expected[i]);
            print(expected[i] + " frames=" + source.getLong("frames") + " bytes=" + original.length() + " sha256=" + sha);
        }
    }

    private void waveform() throws Exception {
        Method property = module.getClass().getDeclaredMethod("getStorage");
        property.setAccessible(true);
        Object storage = property.invoke(module);
        JSONObject source;
        try (InputStream input = getContext().getAssets().open("waveform.wav")) {
            source = (JSONObject) storage.getClass().getMethod("store", InputStream.class, String.class, String.class)
                .invoke(storage, input, "Waveform fixture.wav", "audio/wav");
        }
        String id = source.getString("id");
        File original = new File(isolated.getFilesDir(), "originals/" + id + "/original");
        JSONObject caps = new JSONObject(call("capabilities", new JSONObject()));
        check(caps.getBoolean("waveformTiles"), "Missing waveform capability");
        byte[] bytes = Files.readAllBytes(original.toPath());
        java.nio.ByteBuffer pcm = java.nio.ByteBuffer.wrap(bytes).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        check(pcm.getShort(22) == 1 && pcm.getInt(24) == 48000, "Expected the 48 kHz mono waveform fixture");
        int frames = (bytes.length - 44) / 2;
        for (int index : new int[]{0, 4}) {
            int bucket = 1024, from = index * bucket * 128, end = Math.min(from + bucket * 128, frames);
            JSONObject request = new JSONObject().put("sourceId", id).put("bucketFrames", bucket)
                .put("tileIndex", index).put("requestId", "read-" + index);
            JSONObject tile = new JSONObject(call("waveformTiles", request));
            JSONArray peaks = tile.getJSONArray("peaks");
            check(tile.getLong("startFrame") == from && tile.getLong("endFrame") == end &&
                peaks.length() == (end - from + bucket - 1) / bucket, "Incorrect tile extent");
            for (int i = 0; i < peaks.length(); ++i) {
                int max = 0;
                for (int f = from + i * bucket; f < Math.min(end, from + (i + 1) * bucket); ++f) {
                    max = Math.max(max, Math.abs((int) pcm.getShort(44 + f * 2)));
                }
                check(Math.abs(peaks.getDouble(i) - max / 32768.0) < 0.000001,
                    "Bucket " + i + " differs from the original PCM");
            }
        }
        print("Verified native zoom peaks for full and partial tiles, including the final frame");
    }

    private void concurrency() throws Exception {
        Activity editor = startActivitySync(new Intent(Intent.ACTION_MAIN)
            .setClassName(getTargetContext().getPackageName(), "com.tapecut.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            module.getClass().getMethod("onHostResume").invoke(module);
            JSONArray demo = new JSONArray(call("demo", new JSONObject()));
            JSONObject source = demo.getJSONObject(0);
            JSONObject request = new JSONObject().put("jobId", "parallel-wav").put("name", "Parallel export")
                .put("project", project(source, 240)).put("scope", "project").put("start", 0)
                .put("end", 240 * 48000L).put("format", "wav").put("normalize", true);
            CompletableFuture<String> render = run("render", request);
            waitForMix(request, render);
            JSONObject alias = new JSONObject(request.toString()).put("jobId", "parallel-retried");
            CompletableFuture<String> join = run("render", alias);
            check(!join.isCompletedExceptionally(), "Same-spec retry did not join active work");
            JSONObject edited = new JSONObject(request.toString()).put("jobId", "parallel-conflict").put("name", "Changed");
            try {
                run("render", edited).get(2, TimeUnit.SECONDS);
                throw new AssertionError("Different request was not rejected while exporting");
            } catch (ExecutionException expected) {
                check(expected.getCause().getMessage().contains("running export"), "Unexpected concurrent rejection");
            }

            // Audition through the independently prepared second source while the first renders.
            JSONObject audition = new JSONObject().put("sourceId", demo.getJSONObject(1).getString("id"))
                .put("start", 0).put("end", 480000).put("loop", true);
            run("audition", audition).get(2, TimeUnit.SECONDS);
            JSONObject transport = new JSONObject(call("transport", new JSONObject()));
            check(transport.getBoolean("playing"), "Native transport did not start during render: " + transport);
            check(!render.isDone(), "Preview ran only after the render completed");

            File pinned = new File(isolated.getCacheDir(), "tapecut-pcm/" + source.getString("id") + ".f32");
            File direct = new File(isolated.getFilesDir(), "originals/" + source.getString("id") + "/original");
            boolean usesPcmFile = pinned.isFile();
            run("clearCache", new JSONObject()).get(2, TimeUnit.SECONDS);
            check(direct.isFile(), "Cache clear removed the owned original");
            if (usesPcmFile && !render.isDone()) check(pinned.isFile(), "Cache clear removed active export PCM");
            JSONObject first = new JSONObject(render.get(40, TimeUnit.SECONDS));
            JSONObject retried = new JSONObject(join.get(2, TimeUnit.SECONDS));
            check(first.getString("path").equals(retried.getString("path")), "Same-spec retry published a second artifact");
            check(!pinned.exists(), "Deferred clear did not remove released PCM");

            request.put("jobId", "cancel-primary").put("name", "Cancellation test");
            CompletableFuture<String> firstCancel = run("render", request);
            waitForMix(request, firstCancel);
            JSONObject cancelAlias = new JSONObject(request.toString()).put("jobId", "cancel-alias");
            CompletableFuture<String> secondCancel = run("render", cancelAlias);
            call("cancel", cancelAlias);
            expectCancellation(firstCancel);
            expectCancellation(secondCancel);
            JSONObject cancelled = new JSONObject(call("job", request));
            check("cancelled".equals(cancelled.getString("stage")), "Durable cancellation state missing: " + cancelled);
            print("Audition and cache clear responded while rendering, render source remained readable, " +
                "alias received the same receipt, and alias cancellation stopped the single renderer");
        } finally {
            call("stop", new JSONObject());
            runOnMainSync(editor::finish);
        }
    }

    private void waitForMix(JSONObject request, CompletableFuture<String> render) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 12000;
        while (!render.isDone() && android.os.SystemClock.elapsedRealtime() < deadline) {
            String stage = new JSONObject(call("job", request)).getString("stage");
            if (stage.equals("measuring") || stage.equals("rendering")) return;
            Thread.sleep(10);
        }
        throw new AssertionError("Worker did not reach native mix");
    }

    private void expectCancellation(CompletableFuture<String> result) throws Exception {
        try {
            result.get(2, TimeUnit.SECONDS);
            throw new AssertionError("Cancelled export completed");
        } catch (ExecutionException expected) {
            check(expected.getCause().getMessage().contains("TAPECUT_CANCELLED"), "Unexpected cancellation error");
        }
    }

    private void remote() throws Exception {
        Activity editor = startActivitySync(new Intent(Intent.ACTION_MAIN)
            .setClassName(getTargetContext().getPackageName(), "com.tapecut.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        PowerManager power = isolated.getSystemService(PowerManager.class);
        KeyguardManager keyguard = isolated.getSystemService(KeyguardManager.class);
        boolean originallyDisabled = "true".equals(shell("cmd lock_settings get-disabled").trim());
        if (originallyDisabled) shell("cmd lock_settings set-disabled false");
        try {
            module.getClass().getMethod("onHostResume").invoke(module);
            JSONObject capability = new JSONObject(call("capabilities", new JSONObject()));
            check(capability.getBoolean("remoteProjectTransport"), "Native project transport unavailable");
            JSONObject source = new JSONArray(call("demo", new JSONObject())).getJSONObject(0);
            JSONObject project = project(source, 8).put("id", "remote-first")
                .put("loop", new JSONObject().put("start", 48000).put("end", 384000));
            call("background", new JSONObject().put("enabled", true));
            call("play", new JSONObject().put("project", project).put("fromFrame", 96000).put("loop", true));
            JSONObject initial = awaitTransport(true, project.getString("id"), 1);
            check(initial.getBoolean("loop"), "Actual loop state was not included");
            waitFor("active arrangement foreground service", () -> serviceForeground(true));

            JSONObject playingEdit = new JSONObject(project.toString()).put("revision", 2);
            playingEdit.getJSONArray("tracks").getJSONObject(0).put("gain", 0.8);
            call("updatePlan", new JSONObject().put("project", playingEdit));
            awaitTransport(true, "remote-first", 2);
            getUiAutomation().adoptShellPermissionIdentity("android.permission.MEDIA_CONTENT_CONTROL");
            MediaController controller = awaitMediaController();
            getUiAutomation().dropShellPermissionIdentity();
            module.getClass().getMethod("onHostPause").invoke(module);
            shell("input keyevent 3");
            shell("input keyevent 223");
            waitFor("screen off and keyguard locked", () -> !power.isInteractive() && keyguard.isKeyguardLocked());

            // Deliver actual media key events through Android's media-session dispatcher.
            shell("cmd media_session dispatch pause");
            JSONObject paused = awaitTransport(false, "remote-first", 2);
            long pausedFrame = paused.getLong("frame");
            check(pausedFrame >= 48000 && pausedFrame < 384000 && paused.getBoolean("loop"), "Invalid remote pause frame");
            waitFor("paused media session and ended foreground service", () -> {
                PlaybackState state = controller.getPlaybackState();
                return state != null && state.getState() == PlaybackState.STATE_PAUSED &&
                    (state.getActions() & PlaybackState.ACTION_PLAY) != 0 && !servicePresent();
            });
            Thread.sleep(100);
            check(transport().getLong("frame") == pausedFrame, "Paused frame advanced");

            JSONObject preview = new JSONObject(playingEdit.toString()).put("revision", 999);
            call("updatePlan", new JSONObject().put("project", preview).put("provisional", true));
            check(transport().getLong("projectRevision") == 2, "A provisional plan replaced paused ownership");

            JSONObject committed = new JSONObject(playingEdit.toString()).put("revision", 3)
                .put("loop", new JSONObject().put("start", 288000).put("end", 384000));
            call("updatePlan", new JSONObject().put("project", committed));
            JSONObject retained = awaitTransport(false, "remote-first", 3);
            check(retained.getBoolean("loop") && retained.getLong("frame") == pausedFrame, "Paused revision lost loop or frame");

            java.lang.reflect.Field io = module.getClass().getDeclaredField("io");
            io.setAccessible(true);
            java.util.concurrent.Executor general = (java.util.concurrent.Executor) io.get(module);
            java.util.concurrent.CountDownLatch entered = new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.CountDownLatch releaseIo = new java.util.concurrent.CountDownLatch(1);
            general.execute(() -> {
                entered.countDown();
                try { releaseIo.await(25, TimeUnit.SECONDS); }
                catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            });
            try {
                check(entered.await(2, TimeUnit.SECONDS), "Unrelated I/O blocker did not enter its queue");
                shell("cmd media_session dispatch play");
                waitFor("locked remote resume despite blocked general I/O", () -> {
                    JSONObject position = transport();
                    return position.optBoolean("playing") && position.optLong("projectRevision") == 3 &&
                        position.getLong("frame") >= 288000 && position.getBoolean("loop");
                });
            } finally {
                releaseIo.countDown();
            }
            print("Remote Play finished while the general I/O executor remained blocked.");
            check(!power.isInteractive() && keyguard.isKeyguardLocked(), "Device unlocked before remote playback started");
            waitFor("foreground service promoted after remote Play", () -> serviceForeground(true));
            waitFor("audible output after lock-screen resume", () -> transport().optDouble("peak") > 0.001);
            print("Real Android media keys paused and resumed a locked arrangement. Revision 3 and loop applied after resume.");

            shell("cmd media_session dispatch pause");
            awaitTransport(false, "remote-first", 3);
            Method getStorage = module.getClass().getDeclaredMethod("getStorage");
            getStorage.setAccessible(true);
            Object storage = getStorage.invoke(module);
            Class<?> function = module.getClass().getClassLoader().loadClass("kotlin.jvm.functions.Function0");
            Method mutate = storage.getClass().getMethod("withSourceMutation", String.class, function);
            java.util.concurrent.CountDownLatch locked = new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.CountDownLatch releaseSource = new java.util.concurrent.CountDownLatch(1);
            CompletableFuture<Void> blockedSource = CompletableFuture.runAsync(() -> {
                try {
                    Object blocker = Proxy.newProxyInstance(function.getClassLoader(), new Class<?>[]{function},
                        (proxy, method, args) -> {
                            locked.countDown();
                            releaseSource.await(24, TimeUnit.SECONDS);
                            return null;
                        });
                    mutate.invoke(storage, source.getString("id"), blocker);
                } catch (Exception failure) {
                    throw new RuntimeException(failure);
                }
            });
            try {
                check(locked.await(2, TimeUnit.SECONDS), "Source population lock was not held");
                waitFor("paused service stopped before the timeout case", () -> !servicePresent());
                shell("cmd media_session dispatch play");
                waitFor("a foreground service during limited media preparation", () -> serviceForeground(true));
                long deadline = android.os.SystemClock.elapsedRealtime() + 18_000;
                while (servicePresent() && android.os.SystemClock.elapsedRealtime() < deadline) Thread.sleep(100);
                check(!servicePresent(), "Timed-out preparation kept the playback foreground service");
                JSONObject stillPaused = awaitTransport(false, "remote-first", 3);
                check(stillPaused.getBoolean("loop"), "Timed-out preparation discarded paused controls");
            } finally {
                releaseSource.countDown();
                blockedSource.get(2, TimeUnit.SECONDS);
            }
            Thread.sleep(400);
            check(!transport().getBoolean("playing"), "Timed-out Play resumed after its source became available");
            shell("cmd media_session dispatch play");
            awaitTransport(true, "remote-first", 3);
            print("Timed-out source preparation left retryable controls and never resumed when the blocked source was released.");
            call("stop", new JSONObject());
            waitFor("explicit stop removed the media service", () -> !servicePresent());
            check(!transport().has("projectId"), "Explicit Stop retained remote ownership");
            shell("cmd media_session dispatch play");
            Thread.sleep(200);
            check(!transport().optBoolean("playing") && !transport().has("projectId"), "Stale media Play relaunched a stopped project");

            shell("input keyevent 224");
            shell("wm dismiss-keyguard");
            shell("am start -n com.tapecut/.MainActivity");
            module.getClass().getMethod("onHostResume").invoke(module);
            JSONObject second = new JSONObject(project.toString()).put("id", "remote-second").put("revision", 12);
            call("play", new JSONObject().put("project", second).put("fromFrame", 28800).put("loop", false));
            JSONObject switched = awaitTransport(true, "remote-second", 12);
            check(!switched.getBoolean("loop"), "Project switch inherited old loop");
            call("audition", new JSONObject().put("sourceId", source.getString("id"))
                .put("start", 7200).put("end", 384000).put("loop", true));
            check(transport().getBoolean("playing") && !transport().has("projectId"), "Sampler retained an arrangement");
            module.getClass().getMethod("onHostPause").invoke(module);
            waitFor("sampler stopped in background", () -> !transport().optBoolean("playing") && !servicePresent());
            module.getClass().getMethod("onHostResume").invoke(module);
            call("background", new JSONObject().put("enabled", false));
            call("play", new JSONObject().put("project", second).put("fromFrame", 28800).put("loop", false));
            awaitTransport(true, "remote-second", 12);
            check(!servicePresent(), "Non-opted arrangement started remote media service");
            module.getClass().getMethod("onHostPause").invoke(module);
            waitFor("non-opted arrangement paused and released", () -> !transport().optBoolean("playing") &&
                !transport().has("projectId") && !servicePresent());
            print("Explicit Stop and project switch clear prior ownership. Sampler and non-opted arrangements stop on background.");
        } finally {
            try { call("stop", new JSONObject()); } catch (Exception ignored) {}
            getUiAutomation().dropShellPermissionIdentity();
            shell("input keyevent 224");
            shell("wm dismiss-keyguard");
            if (originallyDisabled) shell("cmd lock_settings set-disabled true");
            runOnMainSync(editor::finish);
        }
    }

    private JSONObject transport() throws Exception {
        return new JSONObject(call("transport", new JSONObject()));
    }

    private JSONObject awaitTransport(boolean playing, String projectId, long revision) throws Exception {
        waitFor("project " + projectId + " revision " + revision + (playing ? " playing" : " paused"), () -> {
            JSONObject state = transport();
            return state.getBoolean("playing") == playing && projectId.equals(state.optString("projectId")) &&
                state.optLong("projectRevision", -1L) == revision;
        });
        return transport();
    }

    private MediaController awaitMediaController() throws Exception {
        MediaSessionManager manager = isolated.getSystemService(MediaSessionManager.class);
        MediaController[] found = new MediaController[1];
        waitFor("registered TapeCut Android MediaSession", () -> {
            for (MediaController controller : manager.getActiveSessions(null)) {
                if ("com.tapecut".equals(controller.getPackageName())) {
                    found[0] = controller;
                    return true;
                }
            }
            return false;
        });
        return found[0];
    }

    @SuppressWarnings("deprecation")
    private boolean servicePresent() {
        return isolated.getSystemService(ActivityManager.class).getRunningServices(100).stream()
            .anyMatch(service -> service.service.getClassName().equals("com.tapecut.storage.TapeCutPlaybackService"));
    }

    @SuppressWarnings("deprecation")
    private boolean serviceForeground(boolean foreground) {
        return isolated.getSystemService(ActivityManager.class).getRunningServices(100).stream()
            .anyMatch(service -> service.service.getClassName().equals("com.tapecut.storage.TapeCutPlaybackService") &&
                foreground == service.foreground);
    }

    private interface Check {
        boolean ok() throws Exception;
    }

    private void waitFor(String reason, Check check) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 6000;
        do {
            if (check.ok()) return;
            Thread.sleep(40);
        } while (android.os.SystemClock.elapsedRealtime() < deadline);
        throw new AssertionError("Timed out waiting for " + reason + "; " + transport());
    }

    private String shell(String command) throws Exception {
        try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(getUiAutomation().executeShellCommand(command));
            java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream()) {
            byte[] bytes = new byte[4096];
            for (int got; (got = input.read(bytes)) >= 0;) output.write(bytes, 0, got);
            return output.toString("UTF-8");
        }
    }

    private void cleanup() {
        isolated.deleteDatabase("tapecut-editor.db");
        for (String entry : new String[]{"originals", "exports", "inbox", "staging", "render-jobs",
                "recovery_wav.json", "recovery_mp3.json", "reclaim-fixture.json"}) {
            remove(new File(isolated.getFilesDir(), entry));
        }
        remove(new File(isolated.getCacheDir(), "tapecut-pcm"));
    }

    private static void remove(File file) {
        File[] contents = file.listFiles();
        if (contents != null) for (File entry : contents) remove(entry);
        if (file.exists() && !file.delete()) throw new AssertionError("Could not clean fixture " + file.getName());
    }

    private static String digest(File file) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream stream = Files.newInputStream(file.toPath())) {
            byte[] data = new byte[64 * 1024];
            for (int got; (got = stream.read(data)) >= 0;) sha.update(data, 0, got);
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : sha.digest()) hex.append(String.format("%02x", value));
        return hex.toString();
    }

    private void print(String message) {
        android.util.Log.i("TapeCutQA", message);
        Bundle status = new Bundle();
        status.putString("stream", "\n" + message + "\n");
        sendStatus(1, status);
    }

    private static void check(boolean passed, String message) {
        if (!passed) throw new AssertionError(message);
    }
}
