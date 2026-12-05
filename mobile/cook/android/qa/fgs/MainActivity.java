package com.tapecut;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.widget.TextView;
import com.tapecut.storage.TapeCutExportService;
import java.lang.reflect.Method;
import kotlin.Unit;

/** Test host for the actual compiled TapeCutExportService. No editor state is mounted. */
public final class MainActivity extends Activity {
    private static final String TAG = "TapeCutFgsProbe";
    private static final int NOTIFICATION_ID = 0x5444;
    private final Handler main = new Handler(Looper.getMainLooper());
    private String lastMode;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        TextView explanation = new TextView(this);
        explanation.setText("TapeCut foreground service QA");
        setContentView(explanation);
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override public void onResume() {
        super.onResume();
        String mode = getIntent().getStringExtra("mode");
        if (mode == null || mode.equals(lastMode)) return;
        lastMode = mode;
        main.post(() -> startFixture(mode));
    }

    private void startFixture(String mode) {
        try {
            if (mode.equals("retry")) {
                check(getPreferences(MODE_PRIVATE).getBoolean("interrupted", false),
                    "retry lost its saved interruption marker");
            }
            TapeCutExportService.Ticket ticket = new TapeCutExportService.Ticket(mode,
                () -> 0.42, () -> {
                    event("CANCEL " + mode);
                    return Unit.INSTANCE;
                }, () -> {
                    if (mode.equals("first")) {
                        check(getPreferences(MODE_PRIVATE).edit().putBoolean("interrupted", true).commit(),
                            "failed to persist interruption marker");
                    }
                    event("OS_TIMEOUT " + mode);
                    return Unit.INSTANCE;
                });
            Object companion = TapeCutExportService.Companion;
            for (Method method : companion.getClass().getMethods()) {
                if (method.getName().startsWith("begin$")) {
                    method.invoke(companion, this, ticket);
                    awaitForeground(ticket, mode, 0);
                    return;
                }
            }
            throw new IllegalStateException("missing compiled TapeCutExportService.begin");
        } catch (Exception failure) {
            Log.e(TAG, "FAIL " + mode, failure);
        }
    }

    private void awaitForeground(TapeCutExportService.Ticket ticket, String mode, int attempt) {
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            Notification progress = null;
            for (StatusBarNotification active : manager.getActiveNotifications()) {
                if (active.getId() == NOTIFICATION_ID) progress = active.getNotification();
            }
            boolean granted = manager.areNotificationsEnabled();
            if (!ticket.getForeground() || (granted &&
                (progress == null || progress.extras.getInt(Notification.EXTRA_PROGRESS) != 42))) {
                check(attempt < 50, "did not reach foreground/progress state");
                main.postDelayed(() -> awaitForeground(ticket, mode, attempt + 1), 100);
                return;
            }
            if (!granted) {
                check(progress == null, "notification is unexpectedly active without permission");
                event("FOREGROUND_WITHOUT_SHADE_NOTIFICATION " + mode);
                ticket.finish();
                return;
            }
            check("Export in progress".contentEquals(progress.extras.getCharSequence(Notification.EXTRA_TITLE)),
                "wrong notification title");
            check(progress.actions != null && progress.actions.length == 1
                && "Cancel export".contentEquals(progress.actions[0].title), "missing cancel notification action");
            event("FOREGROUND_WITH_PROGRESS " + mode);
            if (mode.equals("retry")) {
                progress.actions[0].actionIntent.send();
                main.postDelayed(ticket::finish, 650);
            }
        } catch (Exception failure) {
            ticket.finish();
            Log.e(TAG, "FAIL " + mode, failure);
        }
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new IllegalStateException(message);
    }

    private static void event(String message) {
        Log.i(TAG, message + " pid=" + Process.myPid());
    }
}
