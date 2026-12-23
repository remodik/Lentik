package com.lentik.calls;

import android.content.Intent;
import com.facebook.react.HeadlessJsTaskService;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;

public final class DeclineService extends HeadlessJsTaskService {
    @Override protected HeadlessJsTaskConfig getTaskConfig(Intent intent) {
        if (intent == null || intent.getExtras() == null) return null;
        return new HeadlessJsTaskConfig("LentikDecline", Arguments.fromBundle(intent.getExtras()), 15000, true);
    }
}
