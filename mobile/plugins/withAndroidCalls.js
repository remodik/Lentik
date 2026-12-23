const fs = require("node:fs/promises");
const path = require("node:path");
const {
  AndroidConfig, withAndroidManifest, withAppBuildGradle, withDangerousMod, withMainApplication,
} = require("expo/config-plugins");

function component(name, attributes = {}) {
  return { $: { "android:name": "com.lentik.calls." + name, "android:exported": "false", ...attributes } };
}

module.exports = function withAndroidCalls(config) {
  config = AndroidConfig.Permissions.withPermissions(config, [
    "POST_NOTIFICATIONS", "USE_FULL_SCREEN_INTENT", "FOREGROUND_SERVICE",
    "FOREGROUND_SERVICE_MICROPHONE", "WAKE_LOCK",
  ].map(name => "android.permission." + name));

  config = withAndroidManifest(config, result => {
    const { manifest } = result.modResults;
    manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
    // В приложении должен быть один обработчик FCM. Обычные уведомления принимает базовый класс Expo.
    const messaging = component("LentikMessagingService");
    messaging["intent-filter"] = [{ action: [{ $: { "android:name": "com.google.firebase.MESSAGING_EVENT" } }] }];
    const services = [
      { $: { "android:name": "expo.modules.notifications.service.ExpoFirebaseMessagingService", "tools:node": "remove" } },
      messaging,
      component("DeclineService"),
      component("TalkService", { "android:foregroundServiceType": "microphone" }),
    ];
    const activity = component("LentikCallActivity", {
      "android:theme": "@style/AppTheme",
      "android:showWhenLocked": "true",
      "android:turnScreenOn": "true",
      "android:launchMode": "singleTask",
      "android:taskAffinity": config.android.package + ".calls",
      "android:excludeFromRecents": "true",
      "android:screenOrientation": "portrait",
      "android:configChanges": "keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode",
    });
    for (const [kind, additions] of Object.entries({
      service: services, activity: [activity], receiver: [component("DeclineReceiver")],
    })) {
      const names = new Set(additions.map(item => item.$["android:name"]));
      app[kind] = [...(app[kind] || []).filter(item => !names.has(item.$["android:name"])), ...additions];
    }
    return result;
  });

  config = withMainApplication(config, result => {
    const file = result.modResults;
    const packages = "PackageList(this).packages";
    if (!file.contents.includes("com.lentik.calls.CallPackage")) {
      if (!file.contents.includes(packages)) throw new Error("Не найден список пакетов React Native");
      file.contents = file.contents.replace(packages, packages + ".apply { add(com.lentik.calls.CallPackage()) }");
    }
    return result;
  });
  config = withAppBuildGradle(config, result => {
    const file = result.modResults;
    if (!file.contents.includes("// Lentik calls")) {
      file.contents += "\n// Lentik calls\ndependencies {\n    implementation project(':expo-notifications')\n    implementation 'com.google.firebase:firebase-messaging:24.0.1'\n}\n";
    }
    return result;
  });

  return withDangerousMod(config, ["android", async result => {
    const src = path.join(__dirname, "calls");
    const dest = path.join(result.modRequest.platformProjectRoot, "app/src/main/java/com/lentik/calls");
    await fs.mkdir(dest, { recursive: true });
    for (const name of await fs.readdir(src)) {
      if (name.endsWith(".java")) await fs.copyFile(path.join(src, name), path.join(dest, name));
    }
    return result;
  }]);
};
