const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

const javac = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "javac") : "javac";
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";

test("Версия expo-notifications совпадает с патчем и закреплена без диапазона", () => {
  const version = require("../package.json").dependencies["expo-notifications"];
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(require("../node_modules/expo-notifications/package.json").version, version);
  assert.ok(require("node:fs").existsSync(join(__dirname, "../patches", `expo-notifications+${version}.patch`)));
});

test("Android передаёт последнее нажатие при восстановлении Activity до запуска Expo", {
  skip: spawnSync(javac, ["-version"]).error ? "Требуется JDK" : false,
}, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lentik-push-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(__dirname, "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/notifications");

  // Компилируем настоящую очередь Expo. Для запуска на JVM заменяем только внешние типы.
  const stubs = {
    "android.os.Bundle": "class Bundle {}",
    "android.util.Log": "class Log {}",
    "com.google.firebase.messaging.FirebaseMessagingService": "class FirebaseMessagingService {}",
    "expo.modules.core.interfaces.SingletonModule": "interface SingletonModule { String getName(); }",
    "expo.modules.notifications.notifications.model.Notification": "class Notification {}",
    "expo.modules.notifications.notifications.model.NotificationResponse": "class NotificationResponse {}",
    "expo.modules.notifications.service.delegates.ExpoHandlingDelegate":
      "class ExpoHandlingDelegate { public static class Companion { public static void addListener(Object o) {} } }",
  };
  const files = Object.entries(stubs).map(([name, body]) => {
    const file = join(dir, name.split(".").pop() + ".java");
    writeFileSync(file, "package " + name.slice(0, name.lastIndexOf(".")) + "; public " + body);
    return file;
  });
  const main = join(dir, "PushTest.java");
  writeFileSync(main, `
    import android.os.Bundle;
    import expo.modules.notifications.notifications.NotificationManager;
    import expo.modules.notifications.notifications.interfaces.NotificationListener;
    import java.util.*;
    class PushTest {
      public static void main(String[] args) {
        NotificationManager manager = new NotificationManager();
        Bundle reminder = new Bundle(), chat = new Bundle();
        manager.onNotificationResponseFromExtras(reminder); // onCreate со старым Intent
        manager.onNotificationResponseFromExtras(chat);     // onNewIntent до подписки JS
        List<Bundle> received = new ArrayList<>();
        NotificationListener listener = new NotificationListener() {
          public void onNotificationResponseIntentReceived(Bundle data) { received.add(data); }
        };
        manager.addListener(listener);
        if (!received.equals(List.of(chat))) throw new AssertionError("Expected only the latest chat tap");
        manager.onNotificationResponseFromExtras(reminder);
        if (!received.equals(List.of(chat, reminder))) throw new AssertionError("Live tap missing");
      }
    }
  `);
  execFileSync(javac, ["-d", dir, ...files, main, join(src, "NotificationManager.java"),
    join(src, "interfaces/NotificationManager.java"), join(src, "interfaces/NotificationListener.java")]);
  const result = spawnSync(java, ["-cp", dir, "PushTest"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
