const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

const view = 1, history = 2, send = 4, manage = 1024, adult = 65536;
const path = "/families/family/channels";
const controls = {
  familyScreenStyles: {}, ActionButton: "Action", Choice: "Choice", EditModal: "Modal", ScreenHeader: "Header",
};

async function openChannel(t, base, effective = base) {
  const room = { id: "news", name: "Новости", is_18plus: false };
  const server = {
    room, posts: [], writes: [], reads: 0,
    async get(url, options) {
      if (url === path) return { data: [{ ...this.room }] };
      if (url.startsWith(path + "/news/posts")) {
        this.reads++;
        if (!(effective & history)) throw { response: { status: 403 } };
        const offset = options?.params?.offset ?? 0;
        const data = this.posts.slice(offset, offset + 50);
        this.afterRead?.();
        return { data };
      }
      if (url === "/families/family/permissions/catalog") return { data: { groups: [{ perms: [
        { bit: view, label: "Видеть канал" }, { bit: adult, label: "Доступ к 18+" },
      ] }] } };
      if (url === path + "/news/permissions") return { data: [] };
      if (url === "/families/family/roles") return { data: [{ id: "role", name: "Родитель" }] };
      throw new Error(url);
    },
    async post(url, body) { this.writes.push({ url, body }); },
  };
  const handlers = new Set();
  function useFamilyEvent(handler) {
    React.useEffect(() => {
      handlers.add(handler);
      return () => { handlers.delete(handler); };
    });
  }
  const modules = {
    react: React, "react-native": {
      Text: "Text", View: "View", TouchableOpacity: "Button", ScrollView: "Scroll",
      RefreshControl: "Refresh", ActivityIndicator: "Spinner", Alert: { alert() {} },
    },
    "@react-navigation/native": { useNavigation: () => ({}) }, "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-safe-area-context": { SafeAreaView: "Safe" },
    "expo-secure-store": { getItemAsync: async () => null, setItemAsync: async () => {} },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me", birthday: "1970-01-01" } }) },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_id: "family" } }) },
    "../api/client": server, "../api/errors": { apiErrorMessage: (_, text) => text },
    "../api/familySettings": load("api/familySettings.ts", {}), "../theme": load("theme.ts", {}),
    "../hooks/useFamilyDetails": { useFamilyDetails: () => ({
      rights: { base, channels: { news: effective } }, reload() {},
    }) },
    "../hooks/useFamilyEvent": { useFamilyEvent },
    "./FamilyScreenControls": controls, "../components/FamilyScreenControls": controls,
    "./SettingsFields": { Field: "Field", Check: "Check" }, "../components/SettingsFields": { Field: "Field" },
    "../components/UserAvatar": "Avatar",
  };
  modules["../hooks/useFamilyResource"] = load("hooks/useFamilyResource.ts", modules);
  modules["./FamilyResourceStatus"] = modules["../components/FamilyResourceStatus"] =
    load("components/FamilyResourceStatus.tsx", modules);
  modules["../components/RoomAccess"] = load("components/RoomAccess.tsx", modules);
  modules["../components/RoomEditor"] = load("components/RoomEditor.tsx", modules);
  const Channels = load("screens/ChannelsScreen.tsx", modules).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Channels)); });
  t.after(() => act(() => tree.unmount()));
  await act(async () => tree.root.findByType("Button").props.onPress());
  return {
    tree, server,
    press: label => act(async () => tree.root.findByProps({ label }).props.onPress()),
    has: label => tree.root.findAllByProps({ label }).length > 0,
    text: value => tree.root.findAllByType("Text").some(item => item.children.includes(value)),
    notify: () => act(async () => {
      for (const handler of [...handlers]) handler({ type: "channel_post", channel_id: "news" });
    }),
  };
}

test("Право писать в канал действует и без права читать историю", async t => {
  const { has, press, tree, server } = await openChannel(t, view | send);
  assert.ok(has("Написать в канал"));
  await press("Написать в канал");
  act(() => tree.root.findByProps({ label: "Текст" }).props.onChangeText("Встречаемся завтра"));
  await press("Опубликовать");
  assert.deepEqual(server.writes, [{ url: path + "/news/posts", body: { text: "Встречаемся завтра", media_urls: [] } }]);
  assert.equal(server.reads, 0);
});

test("Право настройки одного канала не разрешает менять доступ участников", async t => {
  const { has, press } = await openChannel(t, view | history, view | history | manage);
  assert.ok(has("Настроить канал"));
  await press("Настроить канал");
  assert.ok(has("Удалить канал"));
  assert.ok(!has("Кто может читать и писать"));
});

test("Локальный запрет настройки канала сохраняет семейное право управлять доступом", async t => {
  const { has } = await openChannel(t, view | history | manage, view | history);
  assert.ok(!has("Настроить канал"));
  assert.ok(has("Настроить доступ"));
});

test("Доступ к разделам 18+ настраивается только для семьи", async t => {
  const { press, text } = await openChannel(t, view | history | manage);
  await press("Настроить канал");
  await press("Кто может читать и писать");
  await press("Родитель");
  assert.ok(text("Видеть канал"));
  assert.ok(!text("Доступ к 18+"));
});

test("После смены канала на 18+ новый пост ждёт подтверждения даже без события настроек", async t => {
  const { server, notify, text, press, has } = await openChannel(t, view | history | adult);
  server.room.is_18plus = true;
  server.posts = [{ id: "one", text: "Закрытая публикация", created_at: "2026-01-01T10:00:00Z" }];
  await notify();
  assert.ok(!text("Закрытая публикация"));
  assert.ok(has("Открыть"));
  await press("Открыть");
  assert.ok(text("Закрытая публикация"));
});

test("При смене 18+ во время загрузки ранних постов проверяется и следующая страница", async t => {
  const { server, notify, text, press, has } = await openChannel(t, view | history | adult);
  server.posts = Array.from({ length: 51 }, (_, n) => ({
    id: String(n), text: "Запись " + n, created_at: "2026-01-01T10:00:00Z",
  }));
  await notify();
  assert.ok(text("Запись 49"));
  assert.ok(!text("Запись 50"));
  server.afterRead = () => { server.room.is_18plus = true; };
  await press("Предыдущие публикации");
  assert.ok(!text("Запись 50"));
  assert.ok(!text("Запись 49"));
  assert.ok(has("Открыть"));
  await press("Открыть");
  await press("Предыдущие публикации");
  assert.ok(text("Запись 50"));
});

test("Разрешение 18+ только в канале не заменяет право в семье", async t => {
  const { server, notify, has, text } = await openChannel(t, view | history | send, view | history | send | adult);
  server.room.is_18plus = true;
  await notify();
  assert.ok(text("Нет доступа к этому каналу."));
  assert.ok(!has("Написать в канал"));
  assert.ok(!has("Открыть"));
});
