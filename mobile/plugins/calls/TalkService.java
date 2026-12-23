package com.lentik.calls;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;

// Запускается только для принятого разговора с разрешённым микрофоном.
public final class TalkService extends Service {
    private static final String CHANNEL = "lentik_conversation";
    static volatile String activeId;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String id = intent.getStringExtra("callId");
        boolean locked = intent.getBooleanExtra("locked", false);
        long answeredAt = intent.getLongExtra("answeredAt", 0);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Текущий разговор", NotificationManager.IMPORTANCE_LOW));

        Intent back = locked
            ? new Intent(this, LentikCallActivity.class).putExtra("callId", id).putExtra("action", "resume")
            : getPackageManager().getLaunchIntentForPackage(getPackageName());
        back.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent end = new Intent(this, DeclineReceiver.class).setAction("com.lentik.calls.end." + id)
            .putExtra("callId", id).putExtra("action", "hangup");
        PendingIntent hangup = PendingIntent.getBroadcast(this, 0, end, PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = PendingIntent.getActivity(this, 1, back, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Person caller = new Person.Builder().setName("Лентик").build();
        Notification notification = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_outgoing)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(answeredAt > 0)
            .setWhen(Math.min(answeredAt, System.currentTimeMillis()))
            .setUsesChronometer(answeredAt > 0)
            .setCategory(Notification.CATEGORY_CALL)
            .setStyle(Notification.CallStyle.forOngoingCall(caller, hangup))
            .build();
        try {
            startForeground(217, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            activeId = id;
        } catch (RuntimeException denied) {
            CallBridge.emit("LentikTalkUnavailable", id);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        if (activeId != null) CallBridge.emit("LentikHangup", activeId);
        stopSelf();
    }

    @Override public void onDestroy() {
        activeId = null;
        super.onDestroy();
    }
}
