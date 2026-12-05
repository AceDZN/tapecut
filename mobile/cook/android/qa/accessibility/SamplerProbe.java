package com.tapecut.accessibilityprobe;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

public final class SamplerProbe extends Instrumentation {
    private static final String TAPE_CUT = "com.tapecut";
    private static final String START = "Selection start";
    private static final String END = "Selection end";
    private UiAutomation automation;

    @Override
    public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override
    public void onStart() {
        Bundle result = new Bundle();
        StringBuilder log = new StringBuilder();
        try {
            automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            AccessibilityServiceInfo serviceInfo = automation.getServiceInfo();
            serviceInfo.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
            automation.setServiceInfo(serviceInfo);
            checkBoundary(START, "00:03.000", "Start");
            checkBoundary(END, "00:06.000", "End");
            exercise(START, "Start", "00:03.000", log);
            exercise(END, "End", "00:06.000", log);
            require(find("Start, 00:03.000").performAction(AccessibilityNodeInfo.ACTION_CLICK),
                "The start time button did not accept click");
            try {
                AccessibilityNodeInfo input = find("Time in minutes and seconds");
                require("android.widget.EditText".contentEquals(input.getClassName()),
                    "The time editor did not expose an EditText role");
                require("00:03.000".contentEquals(input.getText()), "The time editor changed the input value");
                log.append("Opened exact time EditText with 00:03.000.\n");
            } finally {
                automation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK);
            }
            checkBoundary(START, "00:03.000", "Start");
            checkBoundary(END, "00:06.000", "End");
            result.putString("stream", "\n" + log + "PASS TalkBack sampler actions, original range restored\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            if (automation != null) {
                for (AccessibilityWindowInfo window : automation.getWindows()) {
                    appendBoundaries(window.getRoot(), log);
                }
            }
            result.putString("stream", "\n" + log + "FAIL " + failure + "\n");
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void checkBoundary(String boundary, String time, String button) {
        AccessibilityNodeInfo node = find(boundary + ", " + time);
        require("android.widget.SeekBar".contentEquals(node.getClassName()), boundary + " lacks SeekBar role");
        if (node.getRangeInfo() != null) {
            float value = node.getRangeInfo().getCurrent();
            require(value >= node.getRangeInfo().getMin() && value <= node.getRangeInfo().getMax(),
                boundary + " range value is outside its bounds");
        }
        find(button + ", " + time);
    }

    private void exercise(String boundary, String button, String initialTime, StringBuilder log) {
        String initial = boundary + ", " + initialTime;
        AccessibilityNodeInfo node = find(initial);
        require(node.isAccessibilityFocused() || node.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS),
            boundary + " refused accessibility focus");
        int forward = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
        int backward = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
        // React Native dispatches adjustable scroll to JS, then returns the
        // superclass response. The changed range is the success criterion.
        boolean forwardAccepted = node.performAction(forward);
        boolean backwardAccepted;
        String updated;
        try {
            updated = waitForChanged(boundary, initial);
            find(button + updated.substring(boundary.length()));
            AccessibilityNodeInfo moved = find(updated);
            backwardAccepted = moved.performAction(backward);
        } catch (AssertionError failure) {
            AccessibilityNodeInfo current = lookup(boundary + ", ");
            if (current != null && !initial.equals(label(current))) {
                current.performAction(backward);
            }
            throw failure;
        }
        checkBoundary(boundary, initialTime, button);
        log.append(initial).append(" → ").append(updated).append(" → ").append(initial)
            .append(" (Android API flags: ").append(forwardAccepted).append(", ")
            .append(backwardAccepted).append(")\n");
    }

    private String waitForChanged(String boundary, String original) {
        for (int attempt = 0; attempt < 24; attempt++) {
            AccessibilityNodeInfo node = lookup(boundary + ", ");
            if (node != null && !original.equals(label(node))) return label(node);
            SystemClock.sleep(100);
        }
        throw new AssertionError(boundary + " accepted the scroll but kept the same displayed value");
    }

    private AccessibilityNodeInfo find(String key) {
        for (int attempt = 0; attempt < 24; attempt++) {
            AccessibilityNodeInfo node = lookup(key);
            if (node != null) return node;
            SystemClock.sleep(100);
        }
        throw new AssertionError("Accessibility node not found: " + key);
    }

    private AccessibilityNodeInfo lookup(String key) {
        AccessibilityNodeInfo active = search(automation.getRootInActiveWindow(), key);
        if (active != null) return active;
        for (AccessibilityWindowInfo window : automation.getWindows()) {
            AccessibilityNodeInfo match = search(window.getRoot(), key);
            if (match != null) return match;
        }
        return null;
    }

    private void appendBoundaries(AccessibilityNodeInfo node, StringBuilder log) {
        if (node == null) return;
        if ("android.widget.SeekBar".contentEquals(node.getClassName())) {
            log.append("SeekBar package=").append(node.getPackageName())
                .append(" label=").append(label(node)).append('\n');
        }
        for (int i = 0; i < node.getChildCount(); i++) appendBoundaries(node.getChild(i), log);
    }

    private AccessibilityNodeInfo search(AccessibilityNodeInfo node, String key) {
        if (node == null) return null;
        String label = label(node);
        if (TAPE_CUT.contentEquals(node.getPackageName()) && node.isVisibleToUser() &&
            (label.equals(key) || (key.endsWith(", ") && label.startsWith(key))) &&
            (node.isClickable() || "android.widget.SeekBar".contentEquals(node.getClassName())
                || "android.widget.EditText".contentEquals(node.getClassName()))) return node;
        for (int index = 0; index < node.getChildCount(); index++) {
            AccessibilityNodeInfo matching = search(node.getChild(index), key);
            if (matching != null) return matching;
        }
        return null;
    }

    private static String label(AccessibilityNodeInfo node) {
        CharSequence description = node.getContentDescription();
        String base = description != null ? description.toString() : String.valueOf(node.getText());
        if (android.os.Build.VERSION.SDK_INT >= 30 &&
            "android.widget.SeekBar".contentEquals(node.getClassName())) {
            CharSequence state = node.getStateDescription();
            if (state != null && !base.endsWith(state.toString())) return base + ", " + state;
        }
        return base;
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
