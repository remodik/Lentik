package com.lentik.calls;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.common.LifecycleState;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import java.lang.ref.WeakReference;
import org.json.JSONException;
import org.json.JSONObject;

public final class CallBridge extends ReactContextBaseJavaModule {
    private static volatile WeakReference<ReactApplicationContext> mainContext = new WeakReference<>(null);
    private static volatile WeakReference<ReactApplicationContext> callContext = new WeakReference<>(null);
    private static volatile String screenId;
    private static CallBridge microphone;
    private final boolean locked;
    private final Handler timers = new Handler(Looper.getMainLooper());

    CallBridge(ReactApplicationContext context, boolean locked) {
        super(context);
        this.locked = locked;
        if (locked) callContext = new WeakReference<>(context);
        else mainContext = new WeakReference<>(context);
    }

    @Override public String getName() { return "LentikCalls"; }

    static void emit(String event, String id) {
        send(mainContext.get(), event, id);
        send(callContext.get(), event, id);
    }

    private static void send(ReactApplicationContext context, String event, String id) {
        if (context != null && context.hasActiveReactInstance()) {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(event, id);
        }
    }

    static synchronized boolean isBusy() {
        return screenId != null || microphone != null || TalkService.activeId != null;
    }

    static synchronized boolean reserveScreen(String id) {
        if (isBusy()) return false;
        screenId = id;
        send(mainContext.get(), "LentikLockState", id);
        return true;
    }

    static synchronized void releaseScreen(String id) {
        if (id == null || !id.equals(screenId)) return;
        screenId = null;
        send(mainContext.get(), "LentikLockState", null);
    }

    @ReactMethod public void screenCall(Promise result) { result.resolve(screenId); }

    @ReactMethod public void returnToCall() {
        String id = screenId;
        if (id == null) return;
        Context context = getReactApplicationContext();
        context.startActivity(new Intent(context, LentikCallActivity.class).putExtra("callId", id)
            .putExtra("action", "resume").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @ReactMethod public void claimAudio(Promise result) {
        synchronized (CallBridge.class) {
            boolean free = microphone == null && (locked == (screenId != null));
            if (free) microphone = this;
            result.resolve(free);
        }
    }

    @ReactMethod public void releaseAudio() {
        synchronized (CallBridge.class) {
            if (microphone == this) microphone = null;
        }
    }

    @Override public void invalidate() {
        timers.removeCallbacksAndMessages(null);
        releaseAudio();
        super.invalidate();
    }

    // В фоне React Native останавливает JS-таймеры, даже когда служба микрофона работает.
    @ReactMethod public void waitForCallTimer(double ms, Promise result) {
        timers.postDelayed(() -> result.resolve(locked || isBusy()
            || getReactApplicationContext().getLifecycleState() == LifecycleState.RESUMED), (long) ms);
    }

    @ReactMethod public void setUser(String userId) {
        CallAlerts.setUser(getReactApplicationContext(), userId);
        if (userId == null && TalkService.activeId != null) emit("LentikHangup", TalkService.activeId);
    }

    @ReactMethod public void ring(String payload, Promise result) {
        ReactApplicationContext context = getReactApplicationContext();
        try {
            JSONObject data = new JSONObject(payload);
            String id = data.optString("callId");
            CallAlerts.receive(context, data);
            boolean pending = CallAlerts.get(context, id) != null;
            boolean visible = context.getLifecycleState() == LifecycleState.RESUMED
                && context.getSystemService(PowerManager.class).isInteractive()
                && !context.getSystemService(KeyguardManager.class).isKeyguardLocked();
            if (pending && visible) {
                UiThreadUtil.runOnUiThread(() -> {
                    Activity activity = context.getCurrentActivity();
                    if (activity != null && activity.hasWindowFocus() && CallAlerts.get(context, id) != null) {
                        activity.startActivity(new Intent(activity, LentikCallActivity.class)
                            .putExtra("callId", id).putExtra("action", "ring").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    }
                });
            }
            // Без разрешения на уведомления остаётся обычный экран открытого приложения.
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            boolean disabled = !manager.areNotificationsEnabled() ||
                (manager.getNotificationChannel(CallAlerts.CHANNEL_ID) != null &&
                 manager.getNotificationChannel(CallAlerts.CHANNEL_ID).getImportance() == NotificationManager.IMPORTANCE_NONE);
            result.resolve(visible && !pending && !isBusy() && disabled);
        } catch (JSONException ignored) {
            result.resolve(false);
        }
    }

    @ReactMethod public void dismiss(String id) { CallAlerts.dismiss(getReactApplicationContext(), id); }

    @ReactMethod public void answered(String id, Promise result) {
        UiThreadUtil.runOnUiThread(() -> {
            LentikCallActivity screen = LentikCallActivity.find(id);
            result.resolve(screen != null && screen.didAnswer());
        });
    }

    @ReactMethod public void answer(String id, Promise result) {
        UiThreadUtil.runOnUiThread(() -> {
            LentikCallActivity screen = LentikCallActivity.find(id);
            result.resolve(screen != null && screen.accept());
        });
    }

    @ReactMethod public void closeScreen(String id) {
        UiThreadUtil.runOnUiThread(() -> {
            LentikCallActivity screen = LentikCallActivity.find(id);
            if (screen != null) {
                CallAlerts.dismiss(screen, id);
                screen.finishAndRemoveTask();
            }
        });
    }

    @ReactMethod public void startTalk(String id, boolean locked, double answeredAt, Promise result) {
        Context context = getReactApplicationContext();
        try {
            Intent talk = new Intent(context, TalkService.class)
                .putExtra("callId", id).putExtra("locked", locked).putExtra("answeredAt", (long) answeredAt);
            if (id.equals(TalkService.activeId)) {
                // Ответ может прийти уже после сворачивания экрана исходящего вызова.
                context.startService(talk);
            } else if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                    && getReactApplicationContext().getLifecycleState() == LifecycleState.RESUMED) {
                context.startForegroundService(talk);
            } else {
                result.resolve(false);
                return;
            }
            result.resolve(true);
        } catch (RuntimeException denied) {
            result.resolve(false);
        }
    }

    @ReactMethod public void stopTalk(String id) {
        Context context = getReactApplicationContext();
        if (TalkService.activeId == null || id.equals(TalkService.activeId)) {
            context.stopService(new Intent(context, TalkService.class));
        }
    }

    @ReactMethod public void status(Promise result) {
        Context context = getReactApplicationContext();
        CallAlerts.ensureChannel(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        WritableMap status = Arguments.createMap();
        status.putBoolean("notifications", manager.areNotificationsEnabled()
            && manager.getNotificationChannel(CallAlerts.CHANNEL_ID).getImportance() != NotificationManager.IMPORTANCE_NONE);
        status.putBoolean("fullScreen", Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent());
        status.putBoolean("microphone", context.checkSelfPermission(Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED);
        result.resolve(status);
    }

    @ReactMethod public void openSettings(String type, Promise result) {
        Context context = getReactApplicationContext();
        Uri uri = Uri.parse("package:" + context.getPackageName());
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri);
        if ("fullScreen".equals(type) && Build.VERSION.SDK_INT >= 34) {
            intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, uri);
        } else if ("notifications".equals(type)) {
            boolean enabled = context.getSystemService(NotificationManager.class).areNotificationsEnabled();
            intent = new Intent(enabled ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS : Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, CallAlerts.CHANNEL_ID);
        }
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            result.resolve(null);
        } catch (RuntimeException error) {
            result.reject("SETTINGS", "Откройте настройки приложения в телефоне.", error);
        }
    }
}
