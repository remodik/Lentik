const { existsSync } = require("node:fs");
const fs = require("node:fs/promises");
const { isIPv4 } = require("node:net");
const path = require("node:path");
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

module.exports = ({ config }) => {
  const googleServices = process.env.GOOGLE_SERVICES_JSON ||
    (existsSync(path.join(__dirname, "google-services.json")) ? "./google-services.json" : undefined);
  if (googleServices) {
    config.android = { ...config.android, googleServicesFile: googleServices };
  }

  const apiBase = process.env.EXPO_PUBLIC_API_BASE_URL;
  const apiUrl = apiBase ? new URL(apiBase) : null;
  if (!apiUrl || apiUrl.protocol !== "http:") return config;

  const host = apiUrl.hostname;
  // HTTP во внутренней сборке разрешён только для заданного адреса локальной сети.
  if (!isIPv4(host) || !/^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.|127\.)/.test(host)) {
    throw new Error("Для HTTP укажите частный IPv4-адрес API.");
  }

  config = withAndroidManifest(config, (result) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
    application.$["android:networkSecurityConfig"] = "@xml/lentik_network_security";
    return result;
  });

  return withDangerousMod(config, [
    "android",
    async (result) => {
      const resourceDir = path.join(result.modRequest.platformProjectRoot, "app/src/main/res/xml");
      await fs.mkdir(resourceDir, { recursive: true });
      await fs.writeFile(
        path.join(resourceDir, "lentik_network_security.xml"),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false"/>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">${host}</domain>
  </domain-config>
</network-security-config>
`,
      );
      return result;
    },
  ]);
};
