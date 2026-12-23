const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

const javac = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "javac") : "javac";
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";

test("Android обрабатывает звонок без JS, защищает данные и учитывает отмену до доставки", {
  skip: spawnSync(javac, ["-version"]).error ? "Требуется JDK" : false,
}, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lentik-call-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(__dirname, "../plugins/calls");

  // Вместо Android и FCM используем локальные реализации только нужных методов.
  const stubs = {
    "org.json.JSONException": "class JSONException extends Exception {}",
    "org.json.JSONObject": `class JSONObject {
      static Map<String,Map<String,Object>> saved = new HashMap<>();
      Map<String,Object> fields = new HashMap<>();
      public JSONObject() {}
      public JSONObject(String key) throws JSONException {
        if (!saved.containsKey(key)) throw new JSONException();
        fields.putAll(saved.get(key));
      }
      public JSONObject put(String name, Object value) throws JSONException { fields.put(name,value); return this; }
      public String optString(String key) { return fields.getOrDefault(key,"").toString(); }
      public long optLong(String key) { return (long)fields.getOrDefault(key,0L); }
      public String toString() { String k = fields.toString(); saved.put(k,fields); return k; }
    }`,
    "android.content.SharedPreferences": `class SharedPreferences {
      Map<String,Object> map = new HashMap<>();
      public String getString(String k, String fallback) { return (String)map.getOrDefault(k,fallback); }
      public long getLong(String k, long fallback) { return (long)map.getOrDefault(k,fallback); }
      public Map<String,Object> getAll() { return new HashMap<>(map); }
      public Editor edit() { return new Editor(); }
      public class Editor {
        public Editor putString(String k, String value) { map.put(k,value); return this; }
        public Editor putLong(String k, long value) { map.put(k,value); return this; }
        public Editor remove(String k) { map.remove(k); return this; }
        public Editor clear() { map.clear(); return this; }
        public boolean commit() { return true; }
      }
    }`,
    "android.content.Context": `class Context {
      public static final int MODE_PRIVATE = 0;
      public SharedPreferences store = new SharedPreferences();
      public android.app.NotificationManager manager = new android.app.NotificationManager();
      public List<Intent> broadcasts = new ArrayList<>();
      public SharedPreferences getSharedPreferences(String name, int mode) { return store; }
      public <T> T getSystemService(Class<T> type) { return type.cast(manager); }
      public String getPackageName() { return "test"; }
      public void sendBroadcast(Intent i) { broadcasts.add(i); }
      public int checkSelfPermission(String permission) { return 0; }
    }`,
    "android.content.Intent": `class Intent {
      public static final int FLAG_ACTIVITY_NEW_TASK=1, FLAG_ACTIVITY_SINGLE_TOP=2;
      public String action;
      public Map<String,String> extras = new HashMap<>();
      public Intent(Context context, Class<?> type) {}
      public Intent(String action) {this.action = action;}
      public Intent setAction(String s) { action=s; return this; }
      public Intent putExtra(String k, String v) { extras.put(k,v); return this; }
      public Intent addFlags(int n) { return this; }
      public Intent setPackage(String p) { return this; }
    }`,
    "android.Manifest": 'class Manifest { public static class permission { public static String POST_NOTIFICATIONS="push"; } }',
    "android.R": "class R { public static class drawable { public static int sym_call_incoming=1; } }",
    "android.content.pm.PackageManager": "class PackageManager { public static int PERMISSION_GRANTED=0; }",
    "android.media.AudioAttributes": `class AudioAttributes {
      public static int USAGE_NOTIFICATION_RINGTONE, CONTENT_TYPE_SONIFICATION;
      public static class Builder {
        public Builder setUsage(int n) { return this; }
        public Builder setContentType(int n) { return this; }
        public Object build() { return null; }
      }
    }`,
    "android.media.RingtoneManager": "class RingtoneManager { public static int TYPE_RINGTONE; public static Object getDefaultUri(int n) { return null; } }",
    "android.app.NotificationChannel": `class NotificationChannel {
      public NotificationChannel(String id, String label, int n) {}
      public void setSound(Object uri, Object attrs) {}
      public void enableVibration(boolean b) {}
      public int getImportance() { return 4; }
    }`,
    "android.app.NotificationManager": `class NotificationManager {
      public static int IMPORTANCE_HIGH=4, IMPORTANCE_NONE=0;
      public NotificationChannel channel;
      public String visible;
      public int posted;
      public boolean areNotificationsEnabled() { return true; }
      public void createNotificationChannel(NotificationChannel c) { channel=c; }
      public NotificationChannel getNotificationChannel(String id) { return channel; }
      public void notify(String tag, int id, Notification n) { posted++; visible=tag; }
      public void cancel(String tag, int id) { if (tag.equals(visible)) visible=null; }
    }`,
    "android.app.PendingIntent": `class PendingIntent {
      public static final int FLAG_IMMUTABLE=1;
      public static List<android.content.Intent> actions = new ArrayList<>();
      public static PendingIntent getActivity(Object c,int n,android.content.Intent i,int flags) {
        assert flags == FLAG_IMMUTABLE; actions.add(i); return new PendingIntent();
      }
      public static PendingIntent getBroadcast(Object c,int n,android.content.Intent i,int flags) {
        return getActivity(c,n,i,flags);
      }
    }`,
    "android.app.Person": `class Person {
      public static class Builder {
        public Builder setName(String s) { return this; }
        public Builder setImportant(boolean b) { return this; }
        public Person build() { return new Person(); }
      }
    }`,
    "android.app.Notification": `class Notification {
      public int flags;
      public static int FLAG_INSISTENT=1, VISIBILITY_PUBLIC=1, CATEGORY_CALL=1;
      public static class CallStyle { public static Object forIncomingCall(Person p, Object d, Object a) { return null; } }
      public static class Builder {
        public Builder(Object context, String channel) {}
        ${["Style","SmallIcon","Category","Visibility","OnlyAlertOnce","Ongoing","ContentIntent"].map(
          key => `public Builder set${key}(Object x) { return this; }`
        ).join("\n")}
        public Builder setFullScreenIntent(Object i, boolean b) { return this; }
        public Builder setTimeoutAfter(long ms) { assert ms>0 && ms<=45000; return this; }
        public Notification build() { return new Notification(); }
      }
    }`,
    "com.lentik.calls.CallBridge": `class CallBridge {
      static String foreground;
      static boolean isBusy() { return foreground != null; }
    }
    class DeclineReceiver {}
    class LentikCallActivity {}`,
    "com.google.firebase.messaging.RemoteMessage": `class RemoteMessage {
      String body;
      public RemoteMessage(String b) { body=b; }
      public Map<String,String> getData() { return Map.of("body",body); }
      public Object getNotification() { return null; }
    }`,
    "expo.modules.notifications.service.ExpoFirebaseMessagingService": `class ExpoFirebaseMessagingService extends android.content.Context {
      public int ordinary;
      public void onMessageReceived(com.google.firebase.messaging.RemoteMessage message) { ordinary++; }
    }`,
  };
  const files = Object.entries(stubs).map(([name, body]) => {
    const file = join(dir, name.split(".").pop() + ".java");
    writeFileSync(file, "package " + name.slice(0, name.lastIndexOf(".")) + "; import java.util.*; public " + body);
    return file;
  });
  const main = join(dir, "CallsTest.java");
  writeFileSync(main, `
    package com.lentik.calls;
    import android.app.PendingIntent;
    import com.google.firebase.messaging.RemoteMessage;
    import java.util.*;
    import org.json.JSONObject;
    class CallsTest {
      static String id() { return UUID.randomUUID().toString(); }
      static String family=id(), user=id();
      static LentikMessagingService service = new LentikMessagingService();
      static void send(String type, String call, String recipient, long ttl) throws Exception {
        JSONObject data = new JSONObject().put("type",type).put("callId",call).put("familyId",family)
          .put("userId",recipient).put("token","never save").put("callerName","private");
        if (ttl!=0) data.put("expiresAt",System.currentTimeMillis()+ttl);
        service.onMessageReceived(new RemoteMessage(data.toString()));
      }
      static void ring(String call) throws Exception { send("incoming_call",call,user,45000); }
      static void end(String call) throws Exception { send("call_ended",call,user,0); }
      public static void main(String[] args) throws Exception {
        String a=id(), b=id(), c=id();
        service.onMessageReceived(new RemoteMessage("plain text"));
        send("message",a,user,0);
        ring(a);
        CallAlerts.setUser(service,user);
        send("incoming_call",a,id(),45000);
        send("incoming_call",a,user,-1);
        send("incoming_call",a,user,90000);
        ring("incorrect");
        CallBridge.foreground=family;
        ring(a);
        CallBridge.foreground=null;
        end(a); ring(a);
        assert service.manager.posted==0 && service.ordinary==2;

        ring(b); ring(b);
        CallAlerts.setUser(service,user);
        assert service.manager.posted==1 && b.equals(service.manager.visible);
        JSONObject details=CallAlerts.get(service,b);
        assert details.optString("token").isEmpty() && details.optString("callerName").isEmpty();
        assert family.equals(details.optString("familyId"));
        var actions=PendingIntent.actions;
        assert actions.size()==3 && actions.stream().map(i->i.action).distinct().count()==3;
        assert actions.stream().allMatch(i->b.equals(i.extras.get("callId")));
        assert actions.stream().anyMatch(i->"answer".equals(i.extras.get("action")));

        end(a); send("call_ended",b,id(),0);
        assert b.equals(service.manager.visible);
        CallBridge.foreground=family;
        end(b);
        assert service.manager.visible==null && CallAlerts.get(service,b)==null;
        assert service.broadcasts.size()==1 && b.equals(service.broadcasts.get(0).extras.get("callId"));
        CallBridge.foreground=null;
        ring(b); ring(c);
        assert service.manager.posted==2 && c.equals(service.manager.visible);
        CallAlerts.silence(service,c);
        end(c); ring(c);
        assert service.manager.visible==null && service.broadcasts.size()==1;

        String d=id();
        ring(d); CallAlerts.setUser(service,null);
        assert service.manager.visible==null && CallAlerts.get(service,d)==null;
        assert service.broadcasts.size()==2;
        ring(d);
        assert service.manager.posted==3;
      }
    }
  `);
  execFileSync(javac, ["-d", dir, ...files, main, join(src, "CallAlerts.java"), join(src, "LentikMessagingService.java")]);
  const result = spawnSync(java, ["-ea", "-cp", dir, "com.lentik.calls.CallsTest"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
