const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "lentik-deps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("Expo CLI распаковывает шаблон, переименовывает файлы и сохраняет контрольную сумму", async t => {
  const { extractLocalNpmTarballAsync } = require("@expo/cli/build/src/utils/npm");
  const dir = workspace(t);
  const file = join(dir, "template.tgz");
  const cwd = join(dir, "project");
  mkdirSync(join(dir, "package", "android", "HelloWorld"), { recursive: true });
  writeFileSync(join(dir, "package", "gitignore"), "node_modules/");
  writeFileSync(join(dir, "package", "android", "HelloWorld", "name.txt"), "Lentik");
  await require("tar").create({ cwd: dir, gzip: true, file }, ["package"]);
  const checksum = await extractLocalNpmTarballAsync(file, {
    cwd, name: "Lentik", checksumAlgorithm: "sha256",
  });
  assert.equal(checksum, createHash("sha256").update(readFileSync(file)).digest("hex"));
  assert.equal(readFileSync(join(cwd, ".gitignore"), "utf8"), "node_modules/");
  assert.equal(readFileSync(join(cwd, "android", "lentik", "name.txt"), "utf8"), "Lentik");
});

test("Командная строка сохраняет путь к APK с пробелами и кириллицей", () => {
  const { parse, quote } = require("shell-quote");
  const args = ["adb", "install", "Сборки Android/Лентик 1.apk"];
  assert.deepEqual(parse(quote(args)), args);
});

test("Metro получает размеры ресурсов из буфера и из файла с масштабом", async t => {
  const { getAssetData, getAssetSize } = require("metro/src/Assets");
  const file = join(workspace(t), "photo@2x.png");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==", "base64");
  writeFileSync(file, png);
  const { width, height } = getAssetSize("png", png, file);
  assert.deepEqual([width, height], [1, 1]);
  const asset = await getAssetData(file, "photo@2x.png", [], "android", "/assets");
  assert.deepEqual([asset.width, asset.height], [width / 2, height / 2]);
});

test("React Navigation декодирует параметры ссылок с пробелом, кириллицей и знаком &", () => {
  const getStateFromPath = require("@react-navigation/core/lib/commonjs/getStateFromPath").default;
  const state = getStateFromPath("/chat?text=%D0%94%D0%B0+%26+OK");
  assert.equal(state.routes[0].params.text, "Да & OK");
});

test("React Native CLI находит стартовый экран в AndroidManifest, Expo читает plist", t => {
  const getMainActivity = require("@react-native-community/cli-platform-android/build/config/getMainActivity").default;
  const file = join(workspace(t), "AndroidManifest.xml");
  writeFileSync(file, `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application>
      <activity android:name=".CallActivity"/>
      <activity android:name=".MainActivity">
        <intent-filter>
          <action android:name="android.intent.action.MAIN"/>
          <category android:name="android.intent.category.LAUNCHER"/>
        </intent-filter>
      </activity>
    </application>
  </manifest>`);
  assert.equal(getMainActivity(file), ".MainActivity");
  const plist = require("@expo/plist").default;
  const settings = { CFBundleDisplayName: "Лентик", UIFileSharingEnabled: false };
  assert.deepEqual(plist.parse(plist.build(settings)), settings);
});

test("Обновлённый css-select применяет правила SVG через адаптер React Native", () => {
  const { inlineStyles } = require("./load-source.cjs")("../node_modules/react-native-svg/src/css/css.tsx", {
    react: require("react"),
    "react-native-svg": { camelCase: value => value },
    "css-tree": require("css-tree"),
    "css-select": require("css-select"),
  });
  const root = { tag: "svg", props: {}, children: [] };
  const rect = { tag: "rect", props: { class: "tile" }, children: [], parent: root };
  const other = { tag: "rect", props: {}, children: [], parent: root };
  root.children.push({ tag: "style", props: {}, children: ["rect.tile {fill:red}"], parent: root }, rect, other);
  inlineStyles(root);
  assert.equal(rect.props.style.fill, "red");
  assert.equal(other.props.style?.fill, undefined);
});
