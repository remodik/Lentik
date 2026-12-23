package com.lentik.calls;

import com.google.firebase.messaging.RemoteMessage;
import expo.modules.notifications.service.ExpoFirebaseMessagingService;
import org.json.JSONException;
import org.json.JSONObject;

public final class LentikMessagingService extends ExpoFirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        // Expo помещает объект data в строку body. Обычные уведомления оставляем Expo.
        String body = message.getData().get("body");
        if (message.getNotification() == null && body != null) {
            try {
                JSONObject data = new JSONObject(body);
                String type = data.optString("type");
                if ("incoming_call".equals(type) || "call_ended".equals(type)) {
                    CallAlerts.receive(this, data);
                    return;
                }
            } catch (JSONException ignored) {
                // У других сообщений body может быть обычным текстом.
            }
        }
        super.onMessageReceived(message);
    }
}
