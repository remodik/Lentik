package com.lentik.calls;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import java.util.Map;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

public final class CallAlerts {
    public static final String CHANNEL_ID = "lentik_calls";
    private static final String STORE = "lentik_pending_calls";
    private static final String USER = "user";
    private static final String PENDING = "pending";
    private static final String CLOSED = "closed:";
    private static final int NOTIFICATION_ID = 1;
    private static final long RING_MS = 45_000;
    private static final Pattern UUID = Pattern.compile(
        "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    private CallAlerts() {}

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    private static JSONObject pending(SharedPreferences prefs) {
        String saved = prefs.getString(PENDING, null);
        if (saved == null) return null;
        try {
            return new JSONObject(saved);
        } catch (JSONException ignored) {
            return null;
        }
    }

    public static synchronized void setUser(Context context, String userId) {
        SharedPreferences prefs = store(context);
        String user = userId != null && UUID.matcher(userId).matches() ? userId : null;
        if (user != null && user.equals(prefs.getString(USER, null))) return;
        JSONObject current = pending(prefs);
        prefs.edit().clear().putString(USER, user).commit();
        if (current != null) cancel(context, current.optString("callId"), true);
    }

    public static synchronized JSONObject get(Context context, String callId) {
        SharedPreferences prefs = store(context);
        JSONObject data = pending(prefs);
        if (data == null || !data.optString("callId").equals(callId)) return null;
        if (!data.optString("userId").equals(prefs.getString(USER, null))
                || data.optLong("expiresAt") <= System.currentTimeMillis()) {
            dismiss(context, callId);
            return null;
        }
        return data;
    }

    public static synchronized void receive(Context context, JSONObject data) {
        SharedPreferences prefs = store(context);
        String id = data.optString("callId");
        String family = data.optString("familyId");
        String user = prefs.getString(USER, null);
        if (!data.optString("userId").equals(user) || !UUID.matcher(id).matches()
                || !UUID.matcher(family).matches()) return;

        if ("call_ended".equals(data.optString("type"))) {
            dismiss(context, id);
            return;
        }

        long now = System.currentTimeMillis();
        long expires = data.optLong("expiresAt");
        if (!"incoming_call".equals(data.optString("type"))
                || expires <= now || expires > now + RING_MS + 15_000
                || prefs.getLong(CLOSED + id, 0) > now
                || CallBridge.isBusy()) return;

        JSONObject current = pending(prefs);
        if (current != null) {
            if (current.optLong("expiresAt") > now) return;
            dismiss(context, current.optString("callId"));
        }

        if (context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return;
        ensureChannel(context);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL_ID);
        if (channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return;

        // Имя собеседника и название чата приложение получает только после проверки сессии.
        JSONObject call = new JSONObject();
        try {
            call.put("type", "incoming_call").put("callId", id).put("familyId", family)
                .put("userId", user).put("expiresAt", Math.min(expires, now + RING_MS));
        } catch (JSONException ignored) {
            return;
        }
        if (!prefs.edit().putString(PENDING, call.toString()).commit()) return;

        PendingIntent ring = activity(context, id, "ring");
        PendingIntent answer = activity(context, id, "answer");
        Intent decline = new Intent(context, DeclineReceiver.class)
            .setAction("com.lentik.calls.decline." + id).putExtra("callId", id);
        PendingIntent reject = PendingIntent.getBroadcast(context, 0, decline, PendingIntent.FLAG_IMMUTABLE);
        long remaining = call.optLong("expiresAt") - System.currentTimeMillis();
        if (remaining <= 0) {
            dismiss(context, id);
            return;
        }
        Person caller = new Person.Builder().setName("Лентик").setImportant(true).build();
        Notification notification = new Notification.Builder(context, CHANNEL_ID)
            .setStyle(Notification.CallStyle.forIncomingCall(caller, reject, answer))
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setCategory(Notification.CATEGORY_CALL)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setContentIntent(ring)
            .setFullScreenIntent(ring, true)
            .setTimeoutAfter(remaining)
            .build();
        notification.flags |= Notification.FLAG_INSISTENT;
        manager.notify(id, NOTIFICATION_ID, notification);
    }

    private static PendingIntent activity(Context context, String id, String action) {
        Intent intent = new Intent(context, LentikCallActivity.class)
            .setAction("com.lentik.calls." + action + "." + id)
            .putExtra("callId", id).putExtra("action", action)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    public static void ensureChannel(Context context) {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "Входящие звонки", NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        channel.enableVibration(true);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    public static synchronized void dismiss(Context context, String callId) {
        close(context, callId, true);
    }

    public static synchronized void silence(Context context, String callId) {
        close(context, callId, false);
    }

    private static void close(Context context, String callId, boolean broadcast) {
        if (callId == null || !UUID.matcher(callId).matches()) return;
        SharedPreferences prefs = store(context);
        JSONObject current = pending(prefs);
        boolean matches = current != null && callId.equals(current.optString("callId"));
        long now = System.currentTimeMillis();
        // FCM иногда доставляет отмену раньше самого звонка. Помним её дольше TTL.
        SharedPreferences.Editor editor = prefs.edit();
        for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
            if (entry.getKey().startsWith(CLOSED) && (Long) entry.getValue() <= now) editor.remove(entry.getKey());
        }
        if (matches) editor.remove(PENDING);
        editor.putLong(CLOSED + callId, now + 2 * RING_MS).commit();
        if (matches) cancel(context, callId, broadcast);
    }

    private static void cancel(Context context, String callId, boolean broadcast) {
        context.getSystemService(NotificationManager.class).cancel(callId, NOTIFICATION_ID);
        if (broadcast) {
            context.sendBroadcast(new Intent("com.lentik.calls.CLOSED")
                .setPackage(context.getPackageName()).putExtra("callId", callId));
        }
    }
}
