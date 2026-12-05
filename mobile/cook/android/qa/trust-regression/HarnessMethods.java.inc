    private AccessibilityNodeInfo findOwned(String packageSuffix, Match match) {
        ArrayDeque<AccessibilityNodeInfo> nodes = new ArrayDeque<>();
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        if (root != null) nodes.add(root);
        while (!nodes.isEmpty()) {
            AccessibilityNodeInfo node = nodes.removeFirst();
            CharSequence owner = node.getPackageName();
            if (owner != null && owner.toString().endsWith(packageSuffix) && node.isVisibleToUser()
                && match.matches(node)) return node;
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) nodes.add(child);
            }
        }
        return null;
    }

    private AccessibilityNodeInfo findDocument(Match match) {
        return findOwned("documentsui", match);
    }

    private void waitForSystemComponent() {
        AccessibilityNodeInfo title = findOwned("android", n -> {
            String text = String.valueOf(n.getText());
            return text.equals("Quickstep isn't responding") || text.equals("System UI isn't responding");
        });
        if (title == null) return;
        AccessibilityNodeInfo wait = findOwned("android", n -> "android:id/aerr_wait".equals(n.getViewIdResourceName()));
        if (wait != null && wait.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            emit("Selected Wait for Android system dialog: " + title.getText());
        }
    }

    private AccessibilityNodeInfo systemNode(String name, Match match) {
        long until = SystemClock.uptimeMillis() + UI_TIMEOUT;
        do {
            AccessibilityNodeInfo node = findDocument(match);
            if (node != null) return node;
            SystemClock.sleep(100);
        } while (SystemClock.uptimeMillis() < until);
        throw new IllegalStateException("Timed out in Android Files looking for " + name);
    }

    private boolean downloadsTitle(AccessibilityNodeInfo node) {
        AccessibilityNodeInfo parent = node.getParent();
        return equal(node.getText(), "Downloads") && parent != null
            && String.valueOf(parent.getViewIdResourceName()).endsWith(":id/toolbar");
    }

    private void openDownloads() throws Exception {
        AccessibilityNodeInfo roots = systemNode("Show roots", n -> equal(n.getContentDescription(), "Show roots"));
        if (findDocument(this::downloadsTitle) == null) {
            chooseSystemItem(roots);
            chooseSystemItem(systemNode("Downloads drawer row", n -> equal(n.getText(), "Downloads")
                && "android:id/title".equals(n.getViewIdResourceName())));
            systemNode("Downloads toolbar", this::downloadsTitle);
        }
        ui.waitForIdle(250, 5000);
    }

    private AccessibilityNodeInfo fixtureRow(String filename) throws Exception {
        Match wanted = n -> equal(n.getText(), filename) && "android:id/title".equals(n.getViewIdResourceName());
        for (int page = 0; page < 30; page++) {
            AccessibilityNodeInfo row = findDocument(wanted);
            if (row != null) return row;
            AccessibilityNodeInfo list = findDocument(AccessibilityNodeInfo::isScrollable);
            if (list == null || !list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)) break;
            ui.waitForIdle(180, 3000);
        }
        return systemNode(filename, wanted);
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
        shell("input keyevent KEYCODE_WAKEUP");
        shell("wm dismiss-keyguard");
        shell("am force-stop --user " + user + " " + APP);
        // Start in a fresh Activity task without changing any project data.
        String launched = shell("am start -W --user " + user + " -f 0x10008000 -n " + MAIN);
        if (!launched.contains("Status: ok")) throw new IllegalStateException(launched);
        long deadline = SystemClock.uptimeMillis() + 90000;
        Match projects = n -> equal(n.getText(), "Projects") || equal(n.getContentDescription(), "Search projects");
        while (find(projects) == null && SystemClock.uptimeMillis() < deadline) {
            waitForSystemComponent();
            SystemClock.sleep(150);
        }
        if (find(projects) == null) throw new IllegalStateException("Cold launch did not reach Projects: " + launched);
        emit("Cold launch reached Projects");
        findCreationButtons();
        tap(button("New project"));
        tap(label("Files"));
        openDownloads();
        AccessibilityNodeInfo fixture = fixtureRow(filename);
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
        if (mode.equals("hour-open-picker")) selectFixture("ControlHour.mp3", fixtureRow("ControlHour.mp3"));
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
        // This wall time also includes UI polling and a screencap. run.sh checks the actual frames delivered.
        emit("Exact 59:50.000–60:00.000 preview returned to idle; observed UI interval " + elapsed + " ms");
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
        openDownloads();
        AccessibilityNodeInfo save = systemNode("Save button", n -> n.isEnabled() &&
            ("Save".equalsIgnoreCase(String.valueOf(n.getText())) || "Save".equalsIgnoreCase(String.valueOf(n.getContentDescription()))));
        if (!save.performAction(AccessibilityNodeInfo.ACTION_CLICK)) tap(save);
        label("Saved");
        emit("Saved WAV through Android Files: " + stem + ".wav");
    }
