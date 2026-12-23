package com.lentik.calls;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import com.facebook.react.PackageList;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactPackage;
import com.facebook.react.ReactActivity;
import java.util.List;
import com.facebook.react.ReactActivityDelegate;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

// У экрана свой стек. В нём нет навигации по приложению и доступа к переписке.
public final class LentikCallActivity extends ReactActivity {
    private static WeakReference<LentikCallActivity> current = new WeakReference<>(null);
    // Отдельный хост нужен и при уже открытом чате. Иначе Android может показать
    // диалоги основного React-контекста поверх экрана блокировки.
    private static ReactNativeHost callHost;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private String id;
    private JSONObject invitation;
    private boolean answering;

    private final BroadcastReceiver cancelled = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (id.equals(intent.getStringExtra("callId")) && !answering) finishAndRemoveTask();
        }
    };

    static LentikCallActivity find(String callId) {
        LentikCallActivity screen = current.get();
        return screen != null && callId.equals(screen.id) && !screen.isFinishing() ? screen : null;
    }

    @Override protected String getMainComponentName() { return "LentikLockCall"; }

    @Override protected ReactActivityDelegate createReactActivityDelegate() {
        return new ReactActivityDelegate(this, getMainComponentName()) {
            @Override protected ReactNativeHost getReactNativeHost() {
                if (callHost == null) {
                    boolean debug = ((ReactApplication) getApplication()).getReactNativeHost().getUseDeveloperSupport();
                    callHost = new ReactNativeHost(getApplication()) {
                        @Override public boolean getUseDeveloperSupport() { return debug; }
                        @Override protected String getJSMainModuleName() { return ".expo/.virtual-metro-entry"; }
                        @Override protected List<ReactPackage> getPackages() {
                            List<ReactPackage> packages = new PackageList(this).getPackages();
                            packages.add(new CallPackage(true));
                            return packages;
                        }
                    };
                }
                return callHost;
            }

            @Override protected Bundle getLaunchOptions() {
                Bundle props = new Bundle();
                if (invitation != null) {
                    props.putString("invitation", invitation.toString());
                    props.putBoolean("answer", answering);
                }
                return props;
            }
        };
    }

    @Override protected void onCreate(Bundle saved) {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        id = getIntent().getStringExtra("callId");
        invitation = CallAlerts.get(this, id);
        if (invitation != null) {
            current = new WeakReference<>(this);
            registerReceiver(cancelled, new IntentFilter("com.lentik.calls.CLOSED"), Context.RECEIVER_NOT_EXPORTED);
            timer.postDelayed(() -> {
                if (!answering) {
                    CallAlerts.dismiss(this, id);
                    finishAndRemoveTask();
                }
            }, Math.max(0, invitation.optLong("expiresAt") - System.currentTimeMillis()));
            if ("answer".equals(getIntent().getStringExtra("action"))) accept();
        }
        super.onCreate(null);
        if (invitation == null) finishAndRemoveTask();
    }

    boolean didAnswer() { return answering; }

    boolean accept() {
        if (answering) return true;
        if (CallAlerts.get(this, id) == null) return false;
        if (!CallBridge.reserveScreen(id)) return false;
        answering = true;
        CallAlerts.silence(this, id);
        return true;
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (id == null || !id.equals(intent.getStringExtra("callId"))) {
            if (!answering) {
                finish();
                startActivity(intent);
            }
            return;
        }
        if ("answer".equals(intent.getStringExtra("action")) && accept()) {
            CallBridge.emit("LentikAnswer", id);
        }
    }

    @Override public void onBackPressed() {
        if (!answering || id.equals(TalkService.activeId)) {
            moveTaskToBack(true);
        } else {
            finishAndRemoveTask();
        }
    }

    @Override protected void onDestroy() {
        if (current.get() == this) {
            current.clear();
            CallBridge.releaseScreen(id);
        }
        if (invitation != null) unregisterReceiver(cancelled);
        timer.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
