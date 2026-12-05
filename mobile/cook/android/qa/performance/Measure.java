package com.tapecut.measure;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.accessibilityservice.AccessibilityService;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.LinkedHashSet;
import java.util.Set;

public final class Measure extends Instrumentation {
    private static final String APP = "com.tapecut";
    private static final String MAIN = APP + "/.MainActivity";
    private static final String DEMO = "Continue editing Trust the Process";
    private static final long UI_TIMEOUT = 20000;
    private UiAutomation ui;
    private int user;
    private int samples;
    private int generated;
    private String mode;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        user = Integer.parseInt(arguments.getString("user"));
        samples = Integer.parseInt(arguments.getString("samples", "12"));
        generated = Integer.parseInt(arguments.getString("generated", "49"));
        mode = arguments.getString("mode", "all");
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            ui = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            if (mode.equals("editing")) checkEditing();
            if (mode.equals("setup") || mode.equals("all")) seed();
            if (mode.equals("inventory") || mode.equals("all")) inventory();
            if (mode.equals("sample") || mode.equals("all")) measureStartup();
            if (mode.equals("gesture") || mode.equals("all")) measureGestures();
            result.putString("stream", "MEASUREMENT COMPLETE\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("stream", android.util.Log.getStackTraceString(error));
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private String shell(String command) throws Exception {
        try (InputStream source = new ParcelFileDescriptor.AutoCloseInputStream(ui.executeShellCommand(command));
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = source.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toString("UTF-8");
        }
    }

    private void emit(String message) {
        Bundle status = new Bundle();
        status.putString("stream", message + "\n");
        sendStatus(0, status);
    }

    private interface Match { boolean matches(AccessibilityNodeInfo node); }

    private static boolean equal(CharSequence actual, String expected) {
        return actual != null && expected.contentEquals(actual);
    }

    private AccessibilityNodeInfo find(Match match) {
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        if (root == null) return null;
        ArrayDeque<AccessibilityNodeInfo> nodes = new ArrayDeque<>();
        nodes.add(root);
        while (!nodes.isEmpty()) {
            AccessibilityNodeInfo node = nodes.removeFirst();
            if (equal(node.getPackageName(), APP) && node.isVisibleToUser() && match.matches(node)) return node;
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) nodes.add(child);
            }
        }
        return null;
    }

    private AccessibilityNodeInfo await(Match match, String description) {
        long finishBy = SystemClock.uptimeMillis() + UI_TIMEOUT;
        do {
            AccessibilityNodeInfo found = find(match);
            if (found != null) return found;
            SystemClock.sleep(50);
        } while (SystemClock.uptimeMillis() < finishBy);
        throw new IllegalStateException("Timed out waiting for " + description);
    }

    private AccessibilityNodeInfo label(String description) {
        return await(node -> equal(node.getContentDescription(), description) || equal(node.getText(), description), description);
    }

    private AccessibilityNodeInfo button(String description) {
        return await(node -> node.isClickable() && node.isEnabled()
            && (equal(node.getContentDescription(), description) || equal(node.getText(), description)), description);
    }

    private static Rect bounds(AccessibilityNodeInfo node) {
        Rect result = new Rect();
        node.getBoundsInScreen(result);
        return result;
    }

    private void tap(AccessibilityNodeInfo node) {
        Rect area = bounds(node);
        long downAt = SystemClock.uptimeMillis();
        inject(MotionEvent.obtain(downAt, downAt, MotionEvent.ACTION_DOWN, area.centerX(), area.centerY(), 0));
        SystemClock.sleep(18);
        inject(MotionEvent.obtain(downAt, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, area.centerX(), area.centerY(), 0));
    }

    private void inject(MotionEvent event) {
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            if (!ui.injectInputEvent(event, true)) throw new IllegalStateException("Input injection failed");
        } finally { event.recycle(); }
    }

    private void startTarget() throws Exception {
        String output = shell("am start --user " + user + " -n " + MAIN);
        if (output.contains("Error")) throw new IllegalStateException(output);
    }

    private void findCreationButtons() {
        if (find(node -> node.isClickable() && equal(node.getContentDescription(), "New project")) != null) return;
        AccessibilityNodeInfo search = label("Search projects");
        Bundle argument = new Bundle();
        argument.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "No matches benchmark filter");
        if (!search.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, argument)) {
            throw new IllegalStateException("Search filter could not be set");
        }
        label("No projects match this search.");
    }

    private void seed() throws Exception {
        startTarget();
        label("Projects");
        for (int index = 1; index <= generated; index++) {
            long start = SystemClock.uptimeMillis();
            findCreationButtons();
            tap(button("New project"));
            label("Files");
            if (!ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)) {
                throw new IllegalStateException("Could not dismiss Add audio");
            }
            button("Projects");
            label("Saved on device");
            tap(button("Projects"));
            label("Projects");
            if (index % 10 == 0 || index == generated) emit("SEEDED " + index);
            SystemClock.sleep(Math.max(0, 1150 - (SystemClock.uptimeMillis() - start)));
        }
        findCreationButtons();
        tap(button("Try a demo"));
        label("Verse");
        label("Saved on device");
        tap(button("Projects"));
        button(DEMO);
        emit("FIXTURE " + generated + " generated empty projects + populated Trust the Process (5 source files, 5 tracks, 15 clips)");
    }

    private void inventory() throws Exception {
        startTarget();
        button(DEMO);
        Set<String> names = new LinkedHashSet<>();
        for (int page = 0; page <= 30; page++) {
            find(node -> {
                CharSequence description = node.getContentDescription();
                if (description != null && description.toString().startsWith("Actions for ")) {
                    names.add(description.toString());
                }
                return false;
            });
            if (names.size() == generated + 1) break;
            AccessibilityNodeInfo scroll = find(AccessibilityNodeInfo::isScrollable);
            if (scroll == null || !scroll.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)) break;
            SystemClock.sleep(360);
        }
        emit("INVENTORY " + names.size() + " distinct project menus in Projects");
        if (names.size() != generated + 1) {
            throw new IllegalStateException("Expected " + (generated + 1) + " unique project menus");
        }
    }

    // A screenshot closes this interval only after the expected light text has
    // reached a rendered frame in the same bounds reported by accessibility.
    private long confirmFrame(AccessibilityNodeInfo marker, long start) {
        Rect area = bounds(marker);
        long finishBy = start + UI_TIMEOUT;
        do {
            Bitmap frame = ui.takeScreenshot();
            if (frame != null) {
                Bitmap pixels = frame.getConfig() == Bitmap.Config.HARDWARE
                    ? frame.copy(Bitmap.Config.ARGB_8888, false) : frame;
                boolean textInFrame = containsLightText(pixels, area);
                if (pixels != frame) pixels.recycle();
                frame.recycle();
                if (textInFrame) return SystemClock.uptimeMillis() - start;
            }
            SystemClock.sleep(25);
        } while (SystemClock.uptimeMillis() < finishBy);
        throw new IllegalStateException("Expected text not visible in screenshot: " + marker.getText());
    }

    private boolean containsLightText(Bitmap frame, Rect area) {
        if (!area.intersect(0, 0, frame.getWidth(), frame.getHeight())) return false;
        int lightPixels = 0;
        for (int y = area.top; y < area.bottom; y += 2) {
            for (int x = area.left; x < area.right; x += 2) {
                int pixel = frame.getPixel(x, y);
                if (Color.red(pixel) > 170 && Color.green(pixel) > 160 && Color.blue(pixel) > 145
                    && ++lightPixels > 40) return true;
            }
        }
        return false;
    }

    private void measureStartup() throws Exception {
        for (int index = 1; index <= samples; index++) {
            shell("am force-stop --user " + user + " " + APP);
            SystemClock.sleep(450);
            long begin = SystemClock.uptimeMillis();
            startTarget();
            button(DEMO);
            AccessibilityNodeInfo title = label("Trust the Process");
            long projectsNodes = SystemClock.uptimeMillis() - begin;
            long projectsFrame = confirmFrame(title, begin);
            AccessibilityNodeInfo opener = button(DEMO);
            begin = SystemClock.uptimeMillis();
            tap(opener);
            AccessibilityNodeInfo clip = label("Verse");
            button("Play");
            long editorNodes = SystemClock.uptimeMillis() - begin;
            long editorFrame = confirmFrame(clip, begin);
            emit("STARTUP " + index + " " + projectsNodes + " " + projectsFrame + " " + editorNodes + " " + editorFrame);
            SystemClock.sleep(350);
        }
    }

    private String ruler() {
        Set<String> ticks = new LinkedHashSet<>();
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        if (root != null) pending.add(root);
        while (!pending.isEmpty()) {
            AccessibilityNodeInfo node = pending.removeFirst();
            CharSequence value = node.getText();
            if (node.isVisibleToUser() && value != null && value.toString().matches("[0-9]+s")) ticks.add(value.toString());
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.add(child);
            }
        }
        return String.join(",", ticks);
    }

    private static String description(AccessibilityNodeInfo n) {
        CharSequence value = n.getContentDescription();
        return value == null ? "" : value.toString();
    }

    private int timeMs(String value, String prefix) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile(
            java.util.regex.Pattern.quote(prefix) + "(\\d+):(\\d+)\\.(\\d{3})").matcher(value);
        if (!m.find()) return -1;
        return Integer.parseInt(m.group(1)) * 60000 + Integer.parseInt(m.group(2)) * 1000 + Integer.parseInt(m.group(3));
    }

    private int expectTime(String marker, int min, int max) {
        AccessibilityNodeInfo n = await(node -> {
            int t = timeMs(description(node), marker);
            return t >= min && t <= max;
        }, marker + " between " + min + " and " + max + " ms");
        return timeMs(description(n), marker);
    }

    // Fabric can expose a provisional move to accessibility one frame before
    // the release coordinate commits. Compare the settled endpoints.
    private int settledTime(String marker, int min, int max) {
        long until = SystemClock.uptimeMillis() + UI_TIMEOUT;
        int value = expectTime(marker, min, max);
        while (SystemClock.uptimeMillis() < until) {
            SystemClock.sleep(250);
            int next = expectTime(marker, min, max);
            if (next == value) return next;
            value = next;
        }
        throw new IllegalStateException("Unsettled time for " + marker);
    }

    private void dragHandle(String prefix, float distance) {
        Rect r = bounds(await(n -> description(n).startsWith(prefix), prefix));
        drag(r.centerX(), r.centerY(), distance);
    }

    /** Start in a newly imported 10-second sampler, with both edges at the source limits. */
    private void checkEditing() {
        float width = getTargetContext().getResources().getDisplayMetrics().widthPixels;
        expectTime("Start, ", 0, 0);
        expectTime("End, ", 10000, 10000);
        dragHandle("Selection start", width * .13f);
        int start = settledTime("Start, ", 400, 4500);
        dragHandle("Selection end", -width * .16f);
        int end = settledTime("End, ", 5000, 9500);
        emit("Sampler side drags selected " + start + ".." + end + " ms");
        tap(button("Add to arrangement"));
        tap(button("Add clip"));
        int before = settledTime("duration ", end - start - 2, end - start + 2);
        dragHandle("Trim clip end", -width * .13f);
        int shorter = settledTime("duration ", 100, before - 150);
        dragHandle("Trim clip end", width * .08f);
        int longer = settledTime("duration ", shorter + 100, 10000);
        dragHandle("Trim clip start", width * .07f);
        int head = settledTime("duration ", 20, longer - 100);
        dragHandle("Trim clip start", -width * .05f);
        int restored = settledTime("duration ", head + 100, 10000);
        emit("Clip durations after placement, end-in, end-out, start-in, start-out (ms): " +
            before + ", " + shorter + ", " + longer + ", " + head + ", " + restored);
        AccessibilityNodeInfo undo = await(n -> n.isClickable() && description(n).startsWith("Undo"), "Undo");
        tap(undo);
        expectTime("duration ", head - 1, head + 1);
        emit("One Undo restored the duration before the last edge drag");
        tap(button("Play"));
        button("Pause");
        expectTime("Playhead, ", 550, 5500);
        tap(button("Pause"));
        button("Play");
        SystemClock.sleep(350);
        int paused = expectTime("Playhead, ", 250, 6500);
        SystemClock.sleep(400);
        expectTime("Playhead, ", paused, paused);
        tap(button("Play"));
        button("Pause");
        expectTime("Playhead, ", paused + 200, paused + 2200);
        tap(button("Pause"));
        button("Play");
        emit("Play/Pause held at " + paused + " ms and resumed beyond that position");
    }

    private void measureGestures() throws Exception {
        startTarget();
        AccessibilityNodeInfo active = await(
            node -> equal(node.getContentDescription(), DEMO)
                || equal(node.getContentDescription(), "Track Lead vocals"),
            "Trust the Process in Projects or in Arrange");
        if (equal(active.getContentDescription(), DEMO)) tap(active);
        Rect vocals = bounds(label("Track Lead vocals"));
        Rect bass = bounds(label("Track Bass"));
        Rect export = bounds(button("Export"));
        Bitmap screen = ui.takeScreenshot();
        int width = screen.getWidth();
        screen.recycle();
        float left = vocals.right + 20;
        float right = width - 35;
        float center = (left + right) / 2f;
        float y = bass.centerY();
        float far = (right - left) * 0.38f;
        float near = far * 0.46f;
        emit("TIMELINE " + width + " " + left + " " + right + " y=" + y + " marker=" + export.top);
        for (int i = 0; i < 4; i++) {
            final boolean outward = i % 2 == 0;
            captureGesture("pinch-" + i, () -> pinch(center, y, outward ? near : far, outward ? far : near));
        }
        pinch(center, y, near, far);
        SystemClock.sleep(220);
        for (int i = 0; i < 4; i++) {
            final boolean leftward = i % 2 == 0;
            captureGesture("pan-" + i, () -> drag(center, y, leftward ? -far * .8f : far * .8f));
        }
    }

    private interface Gesture { void run(); }

    private void captureGesture(String name, Gesture gesture) throws Exception {
        String before = ruler();
        shell("dumpsys gfxinfo " + APP + " reset");
        long start = System.nanoTime();
        gesture.run();
        long end = System.nanoTime();
        SystemClock.sleep(250);
        String after = ruler();
        String stats = shell("dumpsys gfxinfo " + APP + " framestats");
        StringBuilder profile = new StringBuilder();
        boolean collect = false;
        for (String line : stats.split("\\R")) {
            if (line.trim().equals("---PROFILEDATA---")) collect = !collect;
            else if (collect) profile.append(line).append('\n');
        }
        emit("GESTURE " + name + " " + start + " " + end + " " + before + " " + after
            + "\n" + profile + "GESTURE END");
    }

    private void drag(float x, float y, float distance) {
        long started = SystemClock.uptimeMillis();
        inject(MotionEvent.obtain(started, started, MotionEvent.ACTION_DOWN, x, y, 0));
        for (int step = 1; step <= 20; step++) {
            SystemClock.sleep(11);
            inject(MotionEvent.obtain(started, SystemClock.uptimeMillis(), MotionEvent.ACTION_MOVE, x + distance * step / 20f, y, 0));
        }
        inject(MotionEvent.obtain(started, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x + distance, y, 0));
    }

    private void pinch(float x, float y, float start, float finish) {
        long down = SystemClock.uptimeMillis();
        pointer(down, MotionEvent.ACTION_DOWN, 1, x, y, start);
        pointer(down, MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), 2, x, y, start);
        for (int step = 1; step <= 20; step++) {
            SystemClock.sleep(11);
            pointer(down, MotionEvent.ACTION_MOVE, 2, x, y, start + (finish - start) * step / 20f);
        }
        pointer(down, MotionEvent.ACTION_POINTER_UP | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), 2, x, y, finish);
        pointer(down, MotionEvent.ACTION_UP, 1, x, y, finish);
    }

    private void pointer(long down, int action, int count, float x, float y, float radius) {
        MotionEvent.PointerProperties[] properties = new MotionEvent.PointerProperties[count];
        MotionEvent.PointerCoords[] coordinates = new MotionEvent.PointerCoords[count];
        for (int i = 0; i < count; i++) {
            properties[i] = new MotionEvent.PointerProperties();
            properties[i].id = i;
            properties[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            coordinates[i] = new MotionEvent.PointerCoords();
            coordinates[i].x = i == 0 ? x - radius : x + radius;
            coordinates[i].y = y;
            coordinates[i].size = 1;
            coordinates[i].pressure = 1;
        }
        inject(MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, count, properties, coordinates,
            0, 0, 1, 1, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0));
    }
}
