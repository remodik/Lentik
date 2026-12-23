const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

function List({ data, sections, ListHeaderComponent, ListEmptyComponent, renderItem }) {
  const items = data ?? sections.flatMap(section => section.data);
  return React.createElement("List", {}, ListHeaderComponent, items.length
    ? items.map(item => React.createElement(React.Fragment, { key: item.id }, renderItem({ item })))
    : ListEmptyComponent);
}

async function render(t, name, api, { permissions = {}, startsAt } = {}) {
  const alerts = [];
  const modules = {
    react: React,
    "react-native": {
      View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
      ScrollView: "ScrollView", KeyboardAvoidingView: "KeyboardAvoidingView", Platform: { OS: "android" },
      Alert: { alert: (...args) => alerts.push(args) }, useWindowDimensions: () => ({ width: 320, fontScale: 1.8 }),
      FlatList: List, SectionList: List, ActivityIndicator: "ActivityIndicator", StyleSheet: { create: obj => obj },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "@react-native-community/datetimepicker": "Picker",
    "./AccessibleModal": "Modal",
    "../theme": load("theme.ts", {}),
    "../api/errors": { apiErrorMessage: (_, text) => text },
    "./useFamilyEvent": { useFamilyEvent() {} },
    "../api/client": { get: async () => ({ data: { base: 0, ...permissions } }) },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_id: "family", role: "member" } }) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" } }) },
    ["../api/" + name.toLowerCase()]: api,
  };
  const controls = load("components/FamilyScreenControls.tsx", modules);
  const { default: Screen } = load("screens/" + name + "Screen.tsx", {
    ...modules,
    "../hooks/useFamilyList": load("hooks/useFamilyList.ts", modules),
    "../hooks/useFamilyManagement": load("hooks/useFamilyManagement.ts", modules),
    "../components/FamilyScreenControls": controls,
    "../components/NoteBody": load("components/NoteBody.tsx", modules),
    "../components/FamilyDateTimeField": load("components/FamilyDateTimeField.tsx", {
      ...modules, "./FamilyScreenControls": controls,
    }),
  });
  const element = date => React.createElement(Screen, {
    navigation: { goBack() {} }, route: { params: { startsAt: date } },
  });
  let tree;
  await act(async () => { tree = create(element(startsAt)); });
  t.after(() => act(() => tree.unmount()));
  const button = label => tree.root.findAllByType("Button").find(node =>
    node.props.accessibilityLabel === label ||
    node.findAllByType("Text").some(text => text.children.join("").startsWith(label)));
  return {
    alerts, button, tree,
    press: label => act(async () => button(label).props.onPress()),
    type: (label, text) => act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onChangeText(text)),
    back: () => act(() => tree.root.findByType("Modal").props.onRequestClose()),
    push: date => act(async () => tree.update(element(date))),
  };
}

test("Новая заметка личная по умолчанию, возврат из формы не теряет текст без подтверждения", async t => {
  const notes = [];
  const screen = await render(t, "Notes", {
    listNotes: async () => ({ data: notes }),
    createNote: async (_, payload) => {
      notes.push({ ...payload, id: "one", author_id: "me" });
      return { data: notes[0] };
    },
  });
  await screen.press("Добавить заметку");
  assert.equal(screen.button("Только я").props.accessibilityState.checked, true);
  screen.type("Название", "Мои планы");
  screen.back();
  assert.equal(screen.alerts[0][0], "Закрыть без сохранения?");
  await screen.press("Сохранить для себя");
  assert.equal(notes[0].is_personal, true);
  assert.equal(notes[0].title, "Мои планы");
  await screen.press("Редактировать");
  await screen.press("Вся семья");
  assert.equal(screen.button("Сохранить для семьи").props.disabled, false);
  screen.back();
  act(() => screen.alerts.at(-1)[2].find(item => item.style === "destructive").onPress());
  assert.ok(screen.button("Редактировать"));
});

test("Участник без права на заметки может только прочитать чужую запись", async t => {
  const content = "# Отпуск\n**Август** и [сентябрь](https://example.com)";
  const screen = await render(t, "Notes", {
    listNotes: async () => ({ data: [{ id: "n", author_id: "other", title: "Семейная", content, is_personal: false }] }),
  }, { permissions: { base: 2 ** 18 } });
  assert.ok(screen.tree.root.findByProps({ children: "Отпуск Август и сентябрь" }));
  await screen.press("Семейная");
  const body = screen.tree.root.findByProps({ selectable: true });
  assert.equal(body.findByProps({ accessibilityRole: "header" }).children.join(""), "Отпуск");
  assert.equal(body.findByProps({ children: "Август" }).props.style.fontWeight, "700");
  const link = body.findByProps({ accessibilityRole: "link" });
  assert.equal(link.children.join(""), "сентябрь");
  act(() => link.props.onPress());
  assert.equal(screen.alerts.at(-1)[1], "https://example.com");
  assert.equal(screen.button("Редактировать"), undefined);
  assert.equal(screen.button("Удалить"), undefined);
});

test("Разметка заметки не меняет исходный текст, неподдерживаемые ссылки не открываются", async t => {
  const content = "- Яблоки\n[Рецепт](file:///recipe)\n```\n**текст**\n```";
  const screen = await render(t, "Notes", {
    listNotes: async () => ({ data: [{ id: "n", author_id: "me", title: "Список", content, is_personal: true }] }),
  });
  await screen.press("Список");
  const body = screen.tree.root.findByProps({ selectable: true });
  assert.ok(body.children.includes("• Яблоки"));
  assert.ok(body.children.includes("Рецепт"));
  assert.equal(body.findAllByProps({ accessibilityRole: "link" }).length, 0);
  assert.ok(body.findByProps({ children: "**текст**" }));
  await screen.press("Редактировать");
  assert.equal(screen.tree.root.findByProps({ accessibilityLabel: "Текст заметки" }).props.value, content);
});

test("Модератор может изменить текст общей заметки, видимость задаёт только автор", async t => {
  const note = { id: "n", author_id: "other", title: "Семейная", content: "", is_personal: false };
  let saved;
  const screen = await render(t, "Notes", {
    listNotes: async () => ({ data: [note] }),
    updateNote: async (_, payload) => {
      saved = payload;
      return { data: { ...note, ...payload } };
    },
  }, { permissions: { base: 2 ** 20 } });
  await screen.press("Семейная");
  await screen.press("Редактировать");
  assert.equal(screen.button("Только я"), undefined);
  screen.type("Текст заметки", "Общий план");
  await screen.press("Сохранить для семьи");
  assert.deepEqual(saved, { title: "Семейная", content: "Общий план" });
});

test("Календарь сохраняет локальную дату и интервал семейного напоминания, даже если обновить список не удалось", async t => {
  let saved;
  const screen = await render(t, "Calendar", {
    listEvents: async () => {
      if (saved) throw Error();
      return { data: [] };
    },
    createEvent: async (_, payload) => {
      saved = payload;
      return { data: { ...payload, id: "event", created_by: "me" } };
    },
  }, { startsAt: "2099-12-01T12:00:00Z" });
  await screen.press("Добавить событие");
  screen.type("Название", "Встреча");
  await screen.press("Дата ·");
  const pick = value => act(() => screen.tree.root.findByType("Picker").props.onChange({ type: "set" }, value));
  pick(new Date(2100, 0, 1));
  await screen.press("Время ·");
  pick(new Date(2100, 0, 1, 0, 5));
  await screen.press("Напоминание семье · нет");
  await screen.press("Другое время");
  await screen.press("Дни");
  screen.type("За сколько до начала", "31");
  assert.equal(screen.button("Сохранить").props.disabled, true);
  screen.type("За сколько до начала", "30");
  await screen.press("Сохранить");
  assert.equal(saved.reminder_minutes, 43200);
  assert.equal(saved.starts_at, new Date(2100, 0, 1, 0, 5).toISOString());
  assert.ok(screen.button("Удалить событие «Встреча»"));
  assert.ok(screen.button("Повторить"));
});

test("Перенос встречи на соседний месяц сохраняет длительность и своё время напоминания", async t => {
  const start = new Date(2099, 0, 3, 23, 45);
  let event = {
    id: "one", created_by: "me", title: "Встреча", color: "red", reminder_minutes: 90,
    starts_at: start.toISOString(), ends_at: new Date(2099, 0, 4, 1, 15).toISOString(),
  };
  let patch;
  const screen = await render(t, "Calendar", {
    listEvents: async (_, year, month) => {
      const current = new Date(event.starts_at);
      return { data: current.getUTCFullYear() === year && current.getUTCMonth() + 1 === month ? [event] : [] };
    },
    updateEvent: async (family, id, changes) => {
      assert.equal(family, "family");
      assert.equal(id, "one");
      patch = changes;
      event = { ...event, ...changes };
      return { data: event };
    },
  }, { startsAt: event.starts_at });
  await screen.press("Изменить событие «Встреча»");
  assert.equal(screen.button("Сохранить").props.disabled, true);
  await screen.press("Напоминание семье · за 90 мин");
  assert.equal(screen.button("Другое время").props.accessibilityState.checked, true);
  assert.equal(screen.tree.root.findByProps({ accessibilityLabel: "За сколько до начала" }).props.value, "90");
  await screen.press("Дата ·");
  act(() => screen.tree.root.findByType("Picker").props.onChange({ type: "set" }, new Date(2099, 1, 1)));
  await screen.press("Сохранить");
  assert.deepEqual(patch, {
    starts_at: new Date(2099, 1, 1, 23, 45).toISOString(),
    ends_at: new Date(2099, 1, 2, 1, 15).toISOString(),
  });
  assert.ok(screen.tree.root.findByProps({ children: "Встреча" }));
  await screen.press("Изменить событие «Встреча»");
  await screen.press("Убрать время окончания");
  await screen.press("Напоминание семье · за 90 мин");
  screen.type("За сколько до начала", "75");
  await screen.press("Сохранить");
  assert.deepEqual(patch, { ends_at: null, reminder_minutes: 75 });
});

test("Время окончания необязательно и должно быть позже начала", async t => {
  let saved;
  const start = new Date(2099, 1, 1, 12);
  const screen = await render(t, "Calendar", {
    listEvents: async () => ({ data: [] }),
    createEvent: async (_, payload) => {
      saved = payload;
      return { data: { ...payload, id: "one", created_by: "me" } };
    },
  }, { startsAt: start.toISOString() });
  await screen.press("Добавить событие");
  screen.type("Название", "Обед");
  assert.equal(screen.button("Убрать время окончания"), undefined);
  await screen.press("Указать время окончания");
  const pickEnd = async hour => {
    const timeButtons = screen.tree.root.findAllByType("Button").filter(node =>
      node.findAllByType("Text").some(text => text.children.join("").startsWith("Время ·")));
    await act(async () => timeButtons[1].props.onPress());
    act(() => screen.tree.root.findByType("Picker").props.onChange({ type: "set" }, new Date(2099, 1, 1, hour)));
  };
  await pickEnd(12);
  assert.ok(screen.tree.root.findByProps({ accessibilityRole: "alert" }));
  assert.equal(screen.button("Сохранить").props.disabled, true);
  await pickEnd(14);
  await screen.press("Сохранить");
  assert.equal(saved.starts_at, start.toISOString());
  assert.equal(saved.ends_at, new Date(2099, 1, 1, 14).toISOString());
});

test("Модератор может исправить название прошедшего события без повторной рассылки", async t => {
  const start = new Date(2020, 1, 1, 12);
  const event = {
    id: "one", created_by: "other", title: "Праздник", starts_at: start.toISOString(), reminder_minutes: 10,
  };
  let patch;
  const screen = await render(t, "Calendar", {
    listEvents: async (_, year, month) => ({
      data: year === start.getUTCFullYear() && month === start.getUTCMonth() + 1 ? [event] : [],
    }),
    updateEvent: async (_, id, changes) => {
      patch = changes;
      return { data: { ...event, ...changes } };
    },
  }, { startsAt: event.starts_at, permissions: { base: 2 ** 18 } });
  await screen.press("Изменить событие «Праздник»");
  screen.type("Название", "Семейный праздник");
  await screen.press("Сохранить");
  assert.deepEqual(patch, { title: "Семейный праздник" });
  assert.deepEqual(screen.alerts, []);
});

test("При повторном push в тот же месяц календарь обновляет события без чужих кнопок правки и удаления", async t => {
  const date = new Date(2030, 0, 1, 0, 5);
  const event = { id: "one", created_by: "other", title: "Встреча", starts_at: date.toISOString() };
  let visible = false;
  const screen = await render(t, "Calendar", {
    listEvents: async (_, year, month) => ({
      data: visible && year === date.getUTCFullYear() && month === date.getUTCMonth() + 1 ? [event] : [],
    }),
  }, { startsAt: event.starts_at, permissions: { base: 2 ** 20 } });
  assert.equal(screen.tree.root.findAllByProps({ children: "Встреча" }).length, 0);
  visible = true;
  await screen.push(event.starts_at);
  assert.ok(screen.tree.root.findByProps({ children: "Встреча" }));
  assert.equal(screen.button("Изменить"), undefined);
  assert.equal(screen.button("Удалить"), undefined);
});

const sharedReminder = {
  id: "shared", title: "Встреча", author_id: "other", is_personal: false,
  repeat_rule: "none", is_done: false, remind_at: "2099-01-03T10:00:00Z",
};

test("У выполненного напоминания дата обозначает плановый срок, а не время выполнения", async t => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(16, 0, 0, 0);
  const done = { ...sharedReminder, is_done: true, remind_at: tomorrow.toISOString() };
  const screen = await render(t, "Reminders", { listReminders: async () => ({ data: [done] }) });
  await screen.press("Готовые");
  const labels = screen.tree.root.findAllByType("Text").map(node => node.children.join(""));
  assert.ok(labels.includes("Выполнено"));
  assert.ok(labels.includes("Было запланировано на завтра в 16:00"));
});

test("Напоминания отличают ошибку от пустого списка и скрывают действия участника без прав", async t => {
  let failed = true;
  const screen = await render(t, "Reminders", {
    listReminders: async () => {
      if (failed) throw Error();
      return { data: [sharedReminder] };
    },
  });
  assert.ok(screen.tree.root.findByProps({ accessibilityRole: "alert" }));
  assert.equal(screen.tree.root.findAllByProps({ children: "Напоминаний пока нет" }).length, 0);
  failed = false;
  await screen.press("Повторить");
  assert.ok(screen.tree.root.findByProps({ children: "Встреча" }));
  assert.equal(screen.button("Готово"), undefined);
  assert.equal(screen.button("Изменить"), undefined);
});

test("Можно выбрать точное время личного напоминания и пропустить один повтор по подтверждению", async t => {
  let saved, skipped = false;
  const screen = await render(t, "Reminders", {
    listReminders: async () => ({ data: saved ? [saved] : [] }),
    createReminder: async (_, payload) => {
      saved = { ...payload, id: "r", author_id: "me", is_done: false };
      return { data: saved };
    },
    toggleReminderDone: async () => {
      skipped = true;
      saved.remind_at = "2099-03-22T08:13:00Z";
      return { data: { id: saved.id, is_done: false, next_remind_at: saved.remind_at } };
    },
  });
  await screen.press("Новое напоминание");
  screen.type("Что напомнить", "Позвонить");
  await screen.press("Дата ·");
  const pick = value => act(() => screen.tree.root.findByType("Picker").props.onChange({ type: "set" }, value));
  pick(new Date(2099, 2, 21));
  await screen.press("Время ·");
  pick(new Date(2099, 2, 21, 8, 13));
  await screen.press("Не повторять");
  await screen.press("Каждый день");
  await screen.press("Сохранить для себя");
  assert.equal(saved.remind_at, new Date(2099, 2, 21, 8, 13).toISOString());
  assert.equal(saved.repeat_rule, "daily");
  assert.equal(saved.is_personal, true);
  await screen.press("Пропустить раз");
  assert.equal(skipped, false);
  await act(async () => screen.alerts.at(-1)[2].find(item => item.text === "Пропустить").onPress());
  assert.equal(skipped, true);
});

test("Модератор изменяет общие напоминания без смены видимости и даты", async t => {
  let patch;
  const screen = await render(t, "Reminders", {
    listReminders: async () => ({ data: [sharedReminder] }),
    updateReminder: async (_, payload) => {
      patch = payload;
      return { data: { ...sharedReminder, ...payload } };
    },
  }, { permissions: { base: 2 ** 21 } });
  assert.ok(screen.button("Готово"));
  await screen.press("Изменить напоминание «Встреча»");
  assert.ok(screen.button("Удалить напоминание"));
  assert.equal(screen.button("Только мне"), undefined);
  screen.type("Что напомнить", "Встреча у дома");
  await screen.press("Сохранить для семьи");
  assert.equal(patch.title, "Встреча у дома");
  assert.equal("is_personal" in patch, false);
  assert.equal("remind_at" in patch, false);
});
