    private AccessibilityNodeInfo systemNode(String name) {
        long until = SystemClock.uptimeMillis() + UI_TIMEOUT;
        do {
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            ArrayDeque<AccessibilityNodeInfo> nodes = new ArrayDeque<>();
            if (root != null) nodes.add(root);
            while (!nodes.isEmpty()) {
                AccessibilityNodeInfo node = nodes.removeFirst();
                CharSequence owner = node.getPackageName();
                if (owner != null && owner.toString().contains("documentsui") && node.isVisibleToUser() &&
                    (!name.equals("Downloads") || "android:id/title".equals(node.getViewIdResourceName())) &&
                    (name.equalsIgnoreCase(String.valueOf(node.getContentDescription()))
                        || name.equalsIgnoreCase(String.valueOf(node.getText())))) return node;
                for (int i = 0; i < node.getChildCount(); i++) {
                    AccessibilityNodeInfo child = node.getChild(i);
                    if (child != null) nodes.add(child);
                }
            }
            SystemClock.sleep(80);
        } while (SystemClock.uptimeMillis() < until);
        throw new IllegalStateException("Timed out in Android Files looking for " + name);
    }

    private void chooseSystemItem(AccessibilityNodeInfo node) {
        // Use the document's clickable row even when Files is finishing a drawer animation.
        for (AccessibilityNodeInfo target = node; target != null; target = target.getParent()) {
            if (target.isClickable() && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return;
        }
        tap(node);
    }

    private void take(String name) throws Exception {
        shell("screencap -p /data/local/tmp/tapecut-regression-" + name + ".png");
    }

    private void picker(String filename) throws Exception {
        ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME);
        shell("am force-stop " + APP);
        startTarget();
        label("Projects");
        findCreationButtons();
        tap(button("New project"));
        tap(label("Files"));
        chooseSystemItem(systemNode("Show roots"));
        chooseSystemItem(systemNode("Downloads"));
        AccessibilityNodeInfo fixture = systemNode(filename);
        selectFixture(filename, fixture);
    }

    private void selectFixture(String filename, AccessibilityNodeInfo fixture) {
        long started = SystemClock.uptimeMillis();
        chooseSystemItem(fixture);
        button("Preview");
        emit(filename + " picker tap to enabled Preview: " +
            (SystemClock.uptimeMillis() - started) + " ms");
    }

    private void textField(AccessibilityNodeInfo field, String value) {
        Bundle arguments = new Bundle();
        arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments)) {
            throw new IllegalStateException("Could not enter " + value);
        }
        await(n -> equal(n.getText(), value), "entered value " + value);
    }

    private void setTime(String buttonLabel, String value) {
        tap(button(buttonLabel));
        AccessibilityNodeInfo time = await(n -> n.isEditable()
            && equal(n.getContentDescription(), "Time in minutes and seconds"), "exact time input");
        textField(time, value);
        tap(button("Done"));
    }

    private void checkHour() throws Exception {
        if (mode.equals("hour-open-picker")) selectFixture("ControlHour.mp3", systemNode("ControlHour.mp3"));
        else picker("ControlHour.mp3");
        label("Source 60:00.000");
        SystemClock.sleep(700);
        take("hour-waveform");
        setTime("End, 00:10.000", "60:00.000");
        setTime("Start, 00:00.000", "59:50.000");
        expectTime("Start, ", 3590000, 3590000);
        expectTime("End, ", 3600000, 3600000);
        tap(button("Zoom to selection"));
        long began = SystemClock.uptimeMillis();
        tap(button("Preview"));
        button("Pause preview");
        take("hour-tail-audition");
        button("Preview");
        long elapsed = SystemClock.uptimeMillis() - began;
        if (elapsed < 8500 || elapsed > 15000) {
            throw new IllegalStateException("Unexpected tail audition duration: " + elapsed + " ms");
        }
        emit("Exact 59:50.000–60:00.000 preview played to completion in " + elapsed + " ms");
        tap(button("Sampler options"));
        tap(label("Export selection"));
        AccessibilityNodeInfo filename = await(n -> n.isEditable()
            && equal(n.getContentDescription(), "Filename"), "export filename");
        String stem = "TrustRegressionTail-" + System.currentTimeMillis();
        textField(filename, stem);
        tap(button("Render audio"));
        label("Export ready");
        label(stem + ".wav");
        take("hour-export-ready");
        tap(button("Save file"));
        chooseSystemItem(systemNode("Show roots"));
        chooseSystemItem(systemNode("Downloads"));
        SystemClock.sleep(450);
        AccessibilityNodeInfo save = systemNode("Save");
        if (!save.performAction(AccessibilityNodeInfo.ACTION_CLICK)) tap(save);
        label("Saved");
        emit("Saved WAV through Android Files: " + stem + ".wav");
    }
