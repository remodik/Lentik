package com.lentik.calls;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.facebook.react.HeadlessJsTaskService;
import org.json.JSONObject;

public final class DeclineReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("callId");
        if (id == null) return;
        if ("hangup".equals(intent.getStringExtra("action"))) {
            if (id.equals(TalkService.activeId)) {
                CallBridge.emit("LentikHangup", id);
                context.stopService(new Intent(context, TalkService.class));
            }
            return;
        }
        JSONObject pending = CallAlerts.get(context, id);
        if (pending == null) return;
        CallAlerts.dismiss(context, id);
        Intent decline = new Intent(context, DeclineService.class)
            .putExtra("invitation", pending.toString());
        try {
            if (context.startService(decline) != null) HeadlessJsTaskService.acquireWakeLockNow(context);
        } catch (IllegalStateException ignored) {
            // При запрете фоновой работы звонок всё равно выключен локально.
        }
    }
}
