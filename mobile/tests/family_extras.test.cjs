const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

const base = "https://example.test";
const attachments = (fs = {}, photos = {}) => load("api/attachments.ts", {
  "../config": { API_BASE_URL: base },
  "expo-image-picker": photos,
  "expo-document-picker": {},
  "expo-file-system": fs,
});

function List({ data, renderItem, ListHeaderComponent, ListEmptyComponent }) {
  return React.createElement("List", {}, ListHeaderComponent, data.length
    ? data.map(item => React.createElement(React.Fragment, { key: item.id }, renderItem({ item })))
    : ListEmptyComponent);
}

async function render(t, name, api, manage = false) {
  const alerts = [];
  const handlers = new Set();
  const modules = {
    react: React,
    "react-native": {
      View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
      ScrollView: "ScrollView", KeyboardAvoidingView: "KeyboardAvoidingView", Platform: { OS: "android" },
      Alert: { alert: (...args) => alerts.push(args) }, useWindowDimensions: () => ({ width: 320, fontScale: 1.8 }),
      FlatList: List, Image: "Image", RefreshControl: "RefreshControl",
      ActivityIndicator: "ActivityIndicator", StyleSheet: { create: obj => obj },
      Animated: { Value: class {}, View: "AnimatedView" },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "@react-native-community/datetimepicker": "Picker",
    "@react-navigation/native": { useNavigation: () => ({ goBack() {} }) },
    "expo-secure-store": { getItemAsync: async () => null, setItemAsync: async () => {} },
    "expo-clipboard": { setStringAsync: async () => true },
    "./AccessibleModal": "Modal",
    "../config": { API_BASE_URL: base },
    "../theme": load("theme.ts", {}),
    "../api/errors": { apiErrorMessage: (_, text) => text },
    "../api/client": api,
    "../api/attachments": { ...attachments(), ...api.attachments },
    "../api/gallery": { deleteGalleryItem: api.delete },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_id: "family", role: "member" } }) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" }, token: "local" }) },
    "../components/UserAvatar": "Avatar",
    "../components/AttachmentView": "AttachmentView",
    "../components/VoiceRecorder": "VoiceRecorder",
    "../components/AccessibleModal": { __esModule: true, default: "Modal", useReducedMotion: () => true },
    "../hooks/useFamilyManagement": { useFamilyManagement: () => manage },
    "../hooks/useFamilyEvent": {
      useFamilyEvent(handler) {
        React.useEffect(() => { handlers.add(handler); return () => handlers.delete(handler); }, [handler]);
      },
    },
  };
  const shared = { ...modules, "./FamilyScreenControls": load("components/FamilyScreenControls.tsx", modules) };
  const component = name === "BotActions" || name === "BotDialog";
  const screen = load(component ? "components/BotActions.tsx" : "screens/" + name + "Screen.tsx", {
    ...modules,
    "./FamilyScreenControls": shared["./FamilyScreenControls"],
    "../hooks/useFamilyList": load("hooks/useFamilyList.ts", modules),
    "../hooks/useFamilyResource": load("hooks/useFamilyResource.ts", modules),
    "../components/FamilyScreenControls": shared["./FamilyScreenControls"],
    "../components/FamilyResourceStatus": load("components/FamilyResourceStatus.tsx", shared),
    "../components/FamilyDateTimeField": load("components/FamilyDateTimeField.tsx", shared),
  });
  let tree;
  const props = name === "BotActions" ? { path: "/chat/messages/message", rows: api.rows } : { path: "/chat", chatId: "chat" };
  await act(async () => { tree = create(React.createElement(component ? screen[name] : screen.default, props)); });
  t.after(() => act(() => tree.unmount()));
  const button = label => tree.root.findAllByType("Button").find(node =>
    node.props.accessibilityLabel === label || node.findAllByType("Text").some(text => text.children.join("") === label));
  return {
    ...screen, tree, alerts, button,
    press: label => act(async () => {
      const match = button(label);
      assert.ok(match, label);
      assert.ok(!match.props.disabled, label);
      await match.props.onPress();
    }),
    type: (label, text) => act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onChangeText(text)),
    emit: (type, payload) => act(async () => { handlers.forEach(handle => handle({ type, ...payload })); }),
    content: () => tree.root.findAllByType("Text").map(node => node.children.join("")).join(" "),
  };
}

test("После выхода из семьи очередь галереи отменяет запрос и не отправляет следующий файл", async t => {
  const requests = [];
  let finish;
  const screen = await render(t, "Gallery", {
    async get() { return { data: [] }; },
    attachments: { pickPhotos: async () => ["a", "b"].map(name => ({ name, uri: "file:///" + name, type: "image/png" })) },
    post(_, body, { signal }) {
      requests.push(signal);
      return new Promise(resolve => { finish = resolve; });
    },
  });
  let pending;
  await act(async () => { pending = screen.button("Добавить фото или видео").props.onPress(); });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].aborted, false);
  act(() => screen.tree.unmount());
  assert.equal(requests[0].aborted, true);
  finish({ data: { media_type: "image" } });
  await pending;
  assert.equal(requests.length, 1);
  assert.deepEqual(screen.alerts, []);
});

test("Вложения ограничены хранилищем приложения, очистка не удаляет исходные файлы", async () => {
  const deleted = [];
  const { attachmentUrl, disposeUpload } = attachments({
    cacheDirectory: "file:///cache/", deleteAsync: async uri => deleted.push(uri),
  });
  const url = "/static/uploads/chat_files/123/voice_foo.m4a";
  assert.equal(attachmentUrl(url), base + url);
  assert.equal(attachmentUrl(base + url), base + url);
  for (const unsafe of ["https://other.test" + url, base + ".evil" + url, "/static/uploads/../token.pdf", "file:///test"]) {
    assert.equal(attachmentUrl(unsafe), null);
  }
  for (const uri of ["file:///cache/Audio/recording-12.m4a", "file:///cache/AV/recording-1.m4a",
    "file:///cache/Audio/family.m4a", "file:///data/Audio/recording-99.m4a", "file:///cache/Audio/recording-../family.m4a"]) {
    await disposeUpload({ uri });
  }
  assert.deepEqual(deleted, ["file:///cache/Audio/recording-12.m4a", "file:///cache/AV/recording-1.m4a"]);
});

test("Фото HEIC с временным расширением .jpeg остаётся HEIC, а у JPEG сохраняется исходное имя", async () => {
  const { pickPhotos, attachmentUrl } = attachments({}, {
    MediaTypeOptions: { Images: "Images" },
    launchImageLibraryAsync: async () => ({ canceled: false, assets: [
      { uri: "file:///cache/copy.jpeg", mimeType: "image/heic", fileName: "Семья.HEIC" },
      { uri: "file:///cache/other.jpeg", mimeType: "image/jpeg", fileName: "Праздник.jpg" },
    ] }),
  });
  const files = await pickPhotos();
  assert.deepEqual(files.map(item => [item.name, item.type]), [
    ["Семья.HEIC", "image/heic"], ["Праздник.jpg", "image/jpeg"],
  ]);
  for (const key of ["family/photo.heic", "capsules/family/capsule/photo.jpg", "avatars/photo.jpg"]) {
    const path = "/static/uploads/" + key;
    assert.equal(attachmentUrl(path), base + path);
  }
});

test("Подарки скрывают бронь от автора, чужое желание можно забронировать и освободить", async t => {
  let reserved = false;
  const screen = await render(t, "Wishlists", {
    async get(path) {
      if (path === "/families/family") return { data: { members: [{ user_id: "other", display_name: "Анна" }] } };
      const own = path.endsWith("=me");
      return { data: [{ id: "gift", title: "Книга", priority: "normal", owner_id: own ? "me" : "other",
        is_reserved: own || reserved, reserved_by_user_id: own ? "other" : reserved ? "me" : null }] };
    },
    async post(path) { assert.equal(path, "/families/family/wishlists/gift/reserve"); reserved = true; },
    async delete(path) { assert.equal(path, "/families/family/wishlists/gift/reserve"); reserved = false; },
  });
  assert.doesNotMatch(screen.content(), /Забронировано|Отменить бронь|Я подарю/);
  await screen.press("Анна");
  await screen.press("Я подарю");
  assert.match(screen.content(), /Забронировано · Вы/);
  await screen.press("Отменить бронь");
  assert.ok(screen.button("Я подарю"));
});

test("Покупки обновляются по событию, откатывают ошибку и сохраняют более новую версию", async t => {
  let item = { id: "food", title: "Хлеб", version: 1, is_purchased: false, added_by_user_id: "me" };
  const screen = await render(t, "Wishlists", {
    async get(path) {
      if (path === "/families/family") return { data: { members: [] } };
      if (path.endsWith("shopping-lists")) return { data: [{ id: "list", title: "Магазин" }] };
      return { data: path.endsWith("items") ? [item] : [] };
    },
    async put() { throw new Error("offline"); },
  });
  await screen.press("Покупки");
  await screen.press("Хлеб");
  assert.equal(screen.button("Хлеб").props.accessibilityState.checked, false);
  assert.equal(screen.alerts.length, 1);
  item = { ...item, version: 3, is_purchased: true };
  await screen.emit("shopping_lists_changed");
  assert.equal(screen.button("Хлеб").props.accessibilityState.checked, true);
  assert.deepEqual(screen.mergeItems([item], [{ ...item, version: 2, is_purchased: false }]), [item]);
  assert.deepEqual(screen.mergeItems([item], []), []);
});

test("Запечатанная капсула не показывает текст и вложения даже при ошибочном ответе", async t => {
  const row = { id: "a", title: "Семейный праздник", unlock_at: new Date(Date.now() + 86400000).toISOString(),
    opened: false, your_entries: 1, total_entries: 1, contributors: 1, created_by: "other" };
  const requests = [];
  const screen = await render(t, "TimeCapsules", {
    async get(path) {
      requests.push(path);
      return { data: path.endsWith("capsules") ? [row] : {
        ...row, your_sealed_entries: [{ id: "own", created_at: new Date().toISOString() }],
        entries: [{ id: "own", text: "Сюрприз", created_at: new Date().toISOString(), attachments: [{ url: "/photo" }] }],
      } };
    },
  });
  await screen.press("Записи и вложения");
  assert.equal(requests.at(-1), "/families/family/capsules/a?include_entries=false");
  assert.doesNotMatch(screen.content(), /Сюрприз/);
  assert.equal(screen.tree.root.findAllByType("AttachmentView").length, 0);
  assert.ok(screen.button("Удалить запись"));
  assert.ok(!screen.button("Удалить капсулу"));
  assert.equal(screen.button("Запечатать запись").props.disabled, true);
  screen.type("Послание для семьи", "Письмо");
  assert.equal(screen.button("Запечатать запись").props.disabled, false);
});

test("После срока нужны и явное открытие, и подтверждение сервера", async t => {
  const row = { id: "a", title: "Письмо", unlock_at: new Date(Date.now() - 60000).toISOString(),
    opened: false, your_entries: 1, total_entries: 1, contributors: 1, created_by: "me" };
  let requests = 0;
  const screen = await render(t, "TimeCapsules", {
    async get(path) {
      if (path.endsWith("capsules")) return { data: [row] };
      assert.ok(path.endsWith("include_entries=true"));
      return { data: { ...row, opened: ++requests > 1, your_sealed_entries: [],
        entries: [{ id: "message", text: "Сюрприз", created_at: row.unlock_at, attachments: [{ url: "/photo" }] }] } };
    },
  });
  assert.equal(requests, 0);
  await screen.press("Открыть капсулу");
  assert.doesNotMatch(screen.content(), /Сюрприз/);
  const retry = screen.tree.root.findAllByType("Button").filter(node =>
    node.findAllByType("Text").some(text => text.children.join("") === "Открыть капсулу")).at(-1);
  await act(async () => retry.props.onPress());
  assert.match(screen.content(), /Сюрприз/);
  assert.equal(screen.tree.root.findAllByType("AttachmentView").length, 1);
  assert.ok(screen.button("Удалить капсулу"));
  assert.ok(!screen.button("Удалить запись"));
});

test("Достижения показывают личный прогресс и награды семьи", async t => {
  const screen = await render(t, "Achievements", {
    async get() {
      return { data: {
        catalog: [{ id: "writer", name: "Писатель", current: 3, target: 10, description: "Пишите", icon: "📝" }],
        leaderboard: [{ user_id: "other", display_name: "Анна", badges: [{ achievement_id: "writer", unlocked_at: new Date().toISOString() }] }],
      } };
    },
  });
  assert.match(screen.content(), /3 из 10/);
  await screen.press("Семья");
  assert.match(screen.content(), /Анна.*Писатель/);
  assert.equal(screen.tree.root.findAllByType("Avatar").length, 1);
});

test("Галерея разделяет файлы и видео, фильтрует подписи, не даёт удалить чужой файл", async t => {
  const data = [
    { id: "a", media_type: "image", file_name: "a.jpg", caption: "Цветы", url: "/static/uploads/f/a.jpg", uploaded_by: "me" },
    { id: "b", media_type: "file", file_name: "b.txt", url: "/static/uploads/f/b.txt", uploaded_by: "other" },
    { id: "c", media_type: "video", file_name: "c.mov", url: "/static/uploads/f/c.mov", uploaded_by: "other" },
  ];
  const screen = await render(t, "Gallery", { async get() { return { data }; } });
  assert.equal(screen.tree.root.findByType("Image").props.source.headers.Authorization, "Bearer local");
  assert.deepEqual(screen.filterGallery(data, false, "all", "цветы", "name"), [data[0]]);
  assert.deepEqual(screen.filterGallery(data, false, "video", "", "size"), [data[2]]);
  await screen.press("Файлы");
  await screen.press("b.txt");
  assert.ok(!screen.button("Удалить"));
});

test("Недоступная миниатюра не оставляет дыру в галерее и не мешает открыть фото", async t => {
  const item = { id: "a", media_type: "image", file_name: "a.jpg", url: "/static/uploads/f/a.jpg", uploaded_by: "me" };
  const screen = await render(t, "Gallery", { async get() { return { data: [item] }; } });
  const image = screen.tree.root.findByType("Image");
  const size = image.props.style;
  act(() => image.props.onError());
  const message = screen.tree.root.findAllByType("Text").find(node => node.children[0] === "Нет миниатюры");
  assert.ok(message);
  assert.deepEqual(message.parent.props.style[0], size);
  await screen.press("a.jpg");
  assert.equal(screen.tree.root.findAllByType("AttachmentView").length, 1);
});

test("Готовый бот требует чат, отправляет выбранный час и не предлагает зашифрованные чаты", async t => {
  const calls = [];
  const screen = await render(t, "Bots", {
    async get(path) {
      return { data: path.endsWith("/presets") ? [
        { key: "birthdays", title: "Поздравления", enabled: false, hour: 9, tz_offset_minutes: 180 },
      ] : [{ id: "a", name: "Общий" }, { id: "secret", name: "Закрытый", encryption_protocol: "private" }] };
    },
    async put(...args) { calls.push(args); },
  }, true);
  await screen.press("Настроить бота Поздравления");
  await screen.press("Включён");
  await screen.press("Сохранить");
  assert.equal(calls.length, 0);
  assert.ok(!screen.button("Закрытый"));
  await screen.press("Общий");
  screen.type("Час отправки", "17");
  await screen.press("Сохранить");
  assert.deepEqual(calls, [["/families/family/presets/birthdays", { enabled: true, target_chat_id: "a", hour: 17 }]]);
});

test("Токен нового бота показывается только в окне выдачи и исчезает после закрытия", async t => {
  const bot = { id: "helper", username: "bot", display_name: "Помощник", token_prefix: "local" };
  const screen = await render(t, "Bots", {
    async get(path) { return { data: path.endsWith("/bots") ? [bot] : [] }; },
    async post(path, body) {
      assert.equal(path, "/families/family/bots");
      assert.deepEqual(body, { username: "bot", display_name: "Помощник", description: null });
      return { data: { ...bot, token: "local-test-value" } };
    },
  }, true);
  await screen.press("Свои боты");
  await screen.press("Создать бота");
  screen.type("Имя в чатах", "Помощник");
  screen.type("Уникальное имя", "@bot");
  const save = screen.tree.root.findAllByType("Button").findLast(node =>
    node.findAllByType("Text").some(text => text.children.join("") === "Создать бота"));
  await act(async () => save.props.onPress());
  assert.match(screen.content(), /local-test-value/);
  await screen.press("Скопировать токен");
  await screen.press("Готово");
  await screen.press("Настроить бота Помощник");
  assert.doesNotMatch(screen.content(), /local-test-value/);
  assert.ok(screen.button("Заменить токен"));
});

test("Бот получает нажатие кнопки и несколько выбранных вариантов в сообщении", async t => {
  const calls = [];
  const screen = await render(t, "BotActions", {
    rows: [
      { type: "row", components: [{ type: "button", label: "Участвовать", custom_id: "join" }] },
      { type: "row", components: [{ type: "select", placeholder: "Что принести?", custom_id: "food",
        min_values: 2, max_values: 2, options: [
          { label: "Пирог", value: "pie" }, { label: "Чай", value: "tea" }, { label: "Хлеб", value: "bread" },
        ] }] },
    ],
    async post(...args) { calls.push(args); },
  });
  await screen.press("Участвовать");
  await screen.press("Что принести?");
  await screen.press("Пирог");
  assert.equal(screen.button("Отправить ответ").props.disabled, true);
  await screen.press("Чай");
  assert.equal(screen.button("Хлеб").props.disabled, true);
  await screen.press("Отправить ответ");
  assert.deepEqual(calls, [
    ["/chat/messages/message/interactions", { custom_id: "join", type: "button" }],
    ["/chat/messages/message/interactions", { custom_id: "food", type: "select", values: ["pie", "tea"] }],
  ]);
});

test("Форма бота проверяет обязательное поле, личные ответы видны только в своём чате", async t => {
  const calls = [];
  const screen = await render(t, "BotDialog", { async post(...args) { calls.push(args); } });
  await screen.emit("ephemeral_message", { chat_id: "other", text: "Другой чат" });
  assert.equal(screen.content(), "");
  await screen.emit("modal_open", {
    chat_id: "chat", message_id: "message", interaction_id: "form",
    modal: { title: "Приглашение", inputs: [{ custom_id: "recipient", label: "Кого пригласить?" }] },
  });
  await screen.emit("ephemeral_message", { chat_id: "chat", text: "Ответ получен" });
  await screen.press("Отправить боту");
  assert.equal(calls.length, 0);
  assert.doesNotMatch(screen.content(), /Ответ получен/);
  screen.type("Кого пригласить?", "Анна");
  await screen.press("Отправить боту");
  assert.deepEqual(calls, [["/chat/messages/message/interactions/form/submit", { values: { recipient: "Анна" } }]]);
  assert.match(screen.content(), /Только для вас.*Ответ получен/);
  await screen.press("Закрыть");
  assert.equal(screen.content(), "");
});

test("Во время звонка голосовая запись недоступна, при выходе в фон удаляется черновик", async t => {
  let busy = true;
  let background;
  let stopped = 0;
  const deleted = [];
  const saved = [];
  const uri = "file:///cache/Audio/recording-12.m4a";
  const modules = {
    react: React,
    "react-native": {
      View: "View", Text: "Text", TouchableOpacity: "Button",
      AppState: { addEventListener: (_, listener) => { background = listener; return { remove() {} }; } },
      StyleSheet: { create: obj => obj },
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "./FamilyScreenControls": { ActionButton: "ActionButton", familyScreenStyles: {} },
    "./CallProvider": { useCallBusy: () => busy },
    "../theme": load("theme.ts", {}),
    "../api/attachments": { disposeUpload: async file => deleted.push(file.uri) },
    "expo-file-system": { getInfoAsync: async () => ({ exists: true, size: 125 }) },
    "expo-av": { Audio: {
      requestPermissionsAsync: async () => ({ granted: true }),
      setAudioModeAsync: async () => {},
      RecordingOptionsPresets: { HIGH_QUALITY: {} },
      Recording: { createAsync: async () => ({
        recording: { stopAndUnloadAsync: async () => { stopped++; }, getURI: () => uri },
      }) },
    } },
  };
  const { default: Recorder } = load("components/VoiceRecorder.tsx", modules);
  const element = () => React.createElement(Recorder, { onRecorded: file => saved.push(file) });
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(() => act(() => tree.unmount()));
  const press = label => act(async () => tree.root.findByProps({ label }).props.onPress());
  assert.equal(tree.root.findByProps({ label: "Записать голос" }).props.disabled, true);
  busy = false;
  await act(async () => tree.update(element()));
  await press("Записать голос");
  await act(async () => background("background"));
  assert.equal(stopped, 1);
  assert.deepEqual(deleted, [uri]);
  assert.equal(saved.length, 0);
  await press("Записать голос");
  await press("Завершить запись");
  assert.deepEqual(saved, [{ uri, type: "audio/mp4", name: "voice.m4a", size: 125 }]);
});
