package com.tapecut.fgsrenderprobe;

import android.accessibilityservice.AccessibilityService;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.Instrumentation;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.database.DatabaseErrorHandler;
import android.database.sqlite.SQLiteDatabase;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class RenderTimeoutProbe extends Instrumentation {
    private static final int RATE = 48000;
    private static final int VOICES = 32;
    private static final String EDITOR = "com.tapecut/.MainActivity";
    private static final String SERVICE = "com.tapecut.storage.TapeCutExportService";
    private int seconds;
    private File fixtureRoot;
    private boolean ownsFixture;
    private Context isolated;
    private Object module;
    private Class<?> promiseType;
    private Method execute;
    private CompletableFuture<String> latestRender;

    @Override public void onCreate(Bundle arguments) {
        seconds = Integer.parseInt(arguments.getString("seconds", "240"));
        super.onCreate(arguments);
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        int status = Activity.RESULT_CANCELED;
        try {
            exercise();
            result.putString("stream", "\nPASS actual TapeCut render, Android FGS quota timeout and WAV resume\n");
            status = Activity.RESULT_OK;
        } catch (Throwable failure) {
            result.putString("stream", "\nFAIL " + android.util.Log.getStackTraceString(failure));
        } finally {
            try {
                if (module != null) module.getClass().getMethod("invalidate").invoke(module);
                if (latestRender != null && !latestRender.isDone()) {
                    try {
                        latestRender.get(10, TimeUnit.SECONDS);
                    } catch (ExecutionException expected) {
                        // A completed cancellation can safely release the fixture.
                    }
                }
                if (ownsFixture) remove(fixtureRoot);
            } catch (Throwable failure) {
                result.putString("stream", result.getString("stream") + "\nFixture cleanup issue: " + failure);
                status = Activity.RESULT_CANCELED;
            }
            finish(status, result);
        }
    }

    private void exercise() throws Exception {
        check(seconds >= 30 && seconds <= 1800, "pick an arrangement between 30 and 1800 seconds");
        Context base = getTargetContext().createDeviceProtectedStorageContext();
        fixtureRoot = Files.createTempDirectory(base.getFilesDir().toPath(), "fgs-full-render-probe-").toFile();
        ownsFixture = true;
        File owned = directory(new File(fixtureRoot, "files"));
        File cache = directory(new File(fixtureRoot, "cache"));
        File databases = directory(new File(fixtureRoot, "databases"));
        isolated = new ContextWrapper(base) {
            @Override public Context getApplicationContext() { return this; }
            @Override public File getFilesDir() { return owned; }
            @Override public File getCacheDir() { return cache; }
            @Override public File getDatabasePath(String name) { return new File(databases, name); }
            @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory factory) {
                return openOrCreateDatabase(name, mode, factory, null);
            }
            @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode,
                    SQLiteDatabase.CursorFactory factory, DatabaseErrorHandler errors) {
                return SQLiteDatabase.openOrCreateDatabase(getDatabasePath(name).getPath(), factory, errors);
            }
        };
        getUiAutomation();
        startActivitySync(new Intent(Intent.ACTION_MAIN).setClassName("com.tapecut", "com.tapecut.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        waitForIdleSync();

        ClassLoader loader = getTargetContext().getClassLoader();
        Class<?> contextType = loader.loadClass("com.facebook.react.bridge.ReactApplicationContext");
        Class<?> moduleType = loader.loadClass("com.tapecut.TapeCutModule");
        Object bridge = loader.loadClass("com.facebook.react.bridge.BridgeReactContext")
            .getConstructor(Context.class).newInstance(isolated);
        module = moduleType.getConstructor(contextType).newInstance(bridge);
        promiseType = loader.loadClass("com.facebook.react.bridge.Promise");
        execute = moduleType.getMethod("execute", String.class, String.class, promiseType);
        moduleType.getMethod("onHostResume").invoke(module);
        JSONObject request = createRequest(moduleType);
        CompletableFuture<String> running = run("render", request);
        waitForForegroundAndCheckpoint(running);

        check(getUiAutomation().performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME),
            "Android did not background the activity");
        moduleType.getMethod("onHostPause").invoke(module);
        try {
            running.get(75, TimeUnit.SECONDS);
            throw new AssertionError("Render completed before Android delivered the timeout");
        } catch (ExecutionException expected) {
            check(expected.getCause().getMessage().contains("Android paused this export."),
                "Render failed outside the documented OS interruption path: " + expected.getCause());
        }
        check(!hasForegroundExport(), "Timed-out service remains foreground");
        JSONObject pending = call("job", request);
        long recoveredFrames = pending.optLong("completedFrames");
        check("interrupted".equals(pending.optString("stage")) && pending.optBoolean("canResumeWav")
            && recoveredFrames > 0 && recoveredFrames < request.getLong("end"),
            "No partial recoverable WAV: " + pending);
        report("Android timeout rejected the real render. Recovered WAV frames " + recoveredFrames);

        String launched = shell("am start -W -n " + EDITOR);
        check(launched.contains("Status: ok"), "Could not bring TapeCut to the foreground: " + launched);
        moduleType.getMethod("onHostResume").invoke(module);
        JSONObject resumed = call("render", request);
        JSONObject baseline = call("render", new JSONObject(request.toString())
            .put("jobId", "fgs-fresh").put("name", "FGS fresh baseline"));
        long bytes = 44L + request.getLong("end") * 4;
        check(resumed.getLong("bytes") == bytes && baseline.getLong("bytes") == bytes,
            "Resumed or baseline export has an unexpected WAV length");
        String resumedHash = digest(new File(resumed.getString("path")));
        check(resumedHash.equals(digest(new File(baseline.getString("path")))),
            "Resumed and fresh WAV have different bytes");
        report("Same-job foreground retry matched the uninterrupted " + bytes + "-byte WAV, SHA256 " + resumedHash);
    }

    private JSONObject createRequest(Class<?> moduleType) throws Exception {
        File wav = new File(fixtureRoot, "fixture.wav");
        long frames = (long) RATE * seconds;
        writeWav(wav, seconds);
        Method storageGetter = moduleType.getDeclaredMethod("getStorage");
        storageGetter.setAccessible(true);
        Object storage = storageGetter.invoke(module);
        JSONObject source;
        try (InputStream content = new FileInputStream(wav)) {
            source = (JSONObject) storage.getClass().getMethod("store", InputStream.class, String.class, String.class)
                .invoke(storage, content, "FGS test oscillator.wav", "audio/wav");
        }
        Files.delete(wav.toPath());
        JSONArray tracks = new JSONArray();
        JSONArray clips = new JSONArray();
        for (int index = 0; index < 8; index++) {
            tracks.put(new JSONObject().put("id", "track-" + index).put("name", "Track " + index)
                .put("gain", 1).put("mute", false).put("solo", false));
        }
        for (int index = 0; index < VOICES; index++) {
            clips.put(new JSONObject().put("id", "clip-" + index).put("name", "Voice " + index)
                .put("sourceId", source.getString("id")).put("trackId", "track-" + (index % 8))
                .put("start", 0).put("inFrame", 0).put("outFrame", frames)
                .put("gain", 1.0 / VOICES).put("fadeIn", 192).put("fadeOut", 192));
        }
        JSONObject project = new JSONObject().put("id", "fgs-test").put("name", "FGS test").put("revision", 1)
            .put("masterGain", 1).put("tracks", tracks).put("clips", clips).put("sources", new JSONArray().put(source));
        return new JSONObject().put("jobId", "fgs-timeout").put("name", "FGS Resumed")
            .put("project", project).put("scope", "project").put("start", 0).put("end", frames)
            .put("format", "wav").put("normalize", false);
    }

    private static void writeWav(File file, int seconds) throws Exception {
        int length = RATE * seconds * 2;
        ByteBuffer header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        header.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(length + 36)
            .put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1)
            .putShort((short) 1).putInt(RATE).putInt(RATE * 2).putShort((short) 2).putShort((short) 16)
            .put("data".getBytes(StandardCharsets.US_ASCII)).putInt(length);
        ByteBuffer tone = ByteBuffer.allocate(RATE * 2).order(ByteOrder.LITTLE_ENDIAN);
        for (int frame = 0; frame < RATE; frame++) {
            tone.putShort((short) Math.round(6500 * Math.sin(2 * Math.PI * 427 * frame / RATE)));
        }
        try (BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(file))) {
            out.write(header.array());
            for (int i = 0; i < seconds; i++) out.write(tone.array());
        }
    }

    private void waitForForegroundAndCheckpoint(CompletableFuture<String> running) throws Exception {
        File jobs = new File(isolated.getFilesDir(), "render-jobs");
        long deadline = SystemClock.elapsedRealtime() + 55000;
        boolean sawForeground = false;
        long largestStage = 0;
        while (SystemClock.elapsedRealtime() < deadline && !running.isDone()) {
            if (!sawForeground && hasForegroundExport()) {
                sawForeground = true;
                report("Actual mediaProcessing service reached the foreground");
            }
            File[] folders = jobs.listFiles(File::isDirectory);
            if (folders != null) for (File folder : folders) {
                File work = new File(folder, "mix.checkpoint.pcm.part");
                largestStage = Math.max(largestStage, work.length());
                if (work.length() >= 450000 && hasForegroundExport()) {
                    report("Actual mediaProcessing service foreground; WAV staging bytes " + work.length());
                    return;
                }
            }
            SystemClock.sleep(20);
        }
        throw new AssertionError("Live WAV checkpoint did not appear. Foreground observed: " + sawForeground
            + "; largest WAV stage: " + largestStage + " bytes; render completed: " + running.isDone());
    }

    @SuppressWarnings("deprecation")
    private boolean hasForegroundExport() {
        ActivityManager manager = getTargetContext().getSystemService(ActivityManager.class);
        for (ActivityManager.RunningServiceInfo service : manager.getRunningServices(15)) {
            if (service.foreground && SERVICE.equals(service.service.getClassName())) return true;
        }
        return false;
    }

    private CompletableFuture<String> run(String action, JSONObject payload) throws Exception {
        CompletableFuture<String> receipt = new CompletableFuture<>();
        Object promise = Proxy.newProxyInstance(promiseType.getClassLoader(), new Class<?>[]{promiseType},
            (proxy, method, values) -> {
                if ("resolve".equals(method.getName())) receipt.complete((String) values[0]);
                if ("reject".equals(method.getName())) {
                    receipt.completeExceptionally(new IllegalStateException(java.util.Arrays.toString(values)));
                }
                return null;
            });
        execute.invoke(module, action, payload.toString(), promise);
        if ("render".equals(action)) latestRender = receipt;
        return receipt;
    }

    private JSONObject call(String action, JSONObject payload) throws Exception {
        return new JSONObject(run(action, payload).get(150, TimeUnit.SECONDS));
    }

    private String shell(String command) throws Exception {
        try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(getUiAutomation().executeShellCommand(command))) {
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private void report(String message) {
        Bundle status = new Bundle();
        status.putString("stream", "\n" + message + "\n");
        sendStatus(0, status);
    }

    private static String digest(File file) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] data = new byte[64 * 1024];
            for (int size; (size = input.read(data)) != -1;) sha.update(data, 0, size);
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : sha.digest()) hex.append(String.format("%02x", value & 0xff));
        return hex.toString();
    }

    private static File directory(File path) {
        check(path.mkdirs(), "could not create isolated QA directory " + path);
        return path;
    }

    private static void remove(File path) throws Exception {
        if (path == null || !path.exists()) return;
        File[] children = path.listFiles();
        if (children != null) for (File child : children) remove(child);
        Files.delete(path.toPath());
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
