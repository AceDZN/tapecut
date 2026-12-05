package com.tapecut.auditionprobe;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Times the real sampled preview by observing the production UI across its natural end. */
public final class AuditionProbe extends Instrumentation {
    private UiAutomation automation;
    private String playerPid;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        playerPid = arguments.getString("playerPid", "");
        start();
    }

    @Override public void onStart() {
        Bundle receipt = new Bundle();
        try {
            automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            find("Station.wav", 2500, false);
            find("Start, 00:03.000", 2500);
            find("End, 00:06.000", 2500);
            AccessibilityNodeInfo loop = find("Loop selection", 2000);
            check(!loop.isSelected() && !loop.isChecked(), "Turn off Loop selection for a natural-end test");
            AccessibilityNodeInfo preview = find("Preview", 2000);
            long requested = SystemClock.elapsedRealtime();
            check(preview.performAction(AccessibilityNodeInfo.ACTION_CLICK), "Preview did not accept the click");
            find("Pause preview", 3000);
            long active = SystemClock.elapsedRealtime();
            report("Preview requested at device uptime " + requested + " ms; Pause preview appeared at " + active + " ms");

            Thread sink = new Thread(this::captureSink, "TapeCut QA sink snapshot");
            sink.start();
            find("Preview", 6000);
            long completed = SystemClock.elapsedRealtime();
            long observed = completed - requested;
            check(observed >= 2700 && observed <= 4600, "Unexpected interval through natural completion: " + observed + " ms");
            find("Start, 00:03.000", 2000);
            find("End, 00:06.000", 2000);
            sink.join(3000);
            report("Preview returned naturally at device uptime " + completed + " ms; elapsed " + observed + " ms");
            receipt.putString("stream", "\nPASS sampler audition played to its natural end and preserved 03.000–06.000\n");
            finish(Activity.RESULT_OK, receipt);
        } catch (Throwable failure) {
            receipt.putString("stream", "\nFAIL " + android.util.Log.getStackTraceString(failure));
            finish(Activity.RESULT_CANCELED, receipt);
        }
    }

    private void captureSink() {
        try (InputStream result = new ParcelFileDescriptor.AutoCloseInputStream(
                automation.executeShellCommand("dumpsys media.audio_flinger"))) {
            String text = new String(result.readAllBytes(), StandardCharsets.UTF_8);
            for (String line : text.split("\\R")) {
                if (line.contains("Thread ") && line.contains("type ") && line.contains("output")) report(line.trim());
                if (!playerPid.isEmpty() && line.matches(".*\\b" + playerPid + "\\b.*")) {
                    report("Output mixer client row: " + line.trim());
                }
            }
        } catch (Exception failure) {
            report("Live mixer snapshot unavailable: " + failure.getMessage());
        }
    }

    private AccessibilityNodeInfo find(String label, long timeout) {
        return find(label, timeout, true);
    }

    private AccessibilityNodeInfo find(String label, long timeout, boolean clickable) {
        long until = SystemClock.elapsedRealtime() + timeout;
        while (SystemClock.elapsedRealtime() < until) {
            AccessibilityNodeInfo match = search(automation.getRootInActiveWindow(), label, clickable);
            if (match != null) return match;
            SystemClock.sleep(35);
        }
        throw new AssertionError("Sampler did not expose " + label);
    }

    private AccessibilityNodeInfo search(AccessibilityNodeInfo node, String label, boolean clickable) {
        if (node == null) return null;
        if ("com.tapecut".equals(String.valueOf(node.getPackageName())) && node.isVisibleToUser()
                && (!clickable || node.isClickable()) && (label.equals(String.valueOf(node.getContentDescription()))
                    || label.equals(String.valueOf(node.getText())))) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo match = search(node.getChild(i), label, clickable);
            if (match != null) return match;
        }
        return null;
    }

    private void report(String text) {
        Bundle status = new Bundle();
        status.putString("stream", "\n" + text + "\n");
        sendStatus(0, status);
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
