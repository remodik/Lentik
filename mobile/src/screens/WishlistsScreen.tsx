import React, { useEffect, useState } from "react";
import {
  Alert, Linking, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import type { FamilyDetail } from "../api/types";
import {
  ActionButton, Choice, EditModal, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import { useFamily } from "../context/FamilyContext";
import { useAuth } from "../context/AuthContext";
import { useFamilyEvent } from "../hooks/useFamilyEvent";
import { useFamilyAction, useFamilyResource } from "../hooks/useFamilyResource";
import { themedStyles, colors, spacing } from "../theme";

const priorities = { high: "Высокий", normal: "Обычный", low: "Низкий" };
type Entry = { id: string; title: string };
type Wish = Entry & {
  owner_id: string; price_estimate: string | null; priority: keyof typeof priorities;
  url: string | null; comment: string | null; is_received: boolean;
  reserved_by_user_id: string | null; is_reserved: boolean;
};
type Item = Entry & {
  is_purchased: boolean; added_by_user_id: string | null;
  purchased_by_user_id: string | null; version: number;
};
type Names = (id: string | null) => string;

function Checkbox({ title, checked, onPress, disabled, strike }: {
  title: string; checked: boolean; onPress: () => void; disabled?: boolean; strike?: boolean;
}) {
  return (
    <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel={title}
      accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress} style={styles.checkbox}>
      <Ionicons name={checked ? "checkbox" : "square-outline"} size={28} color={colors.primaryDark} />
      <Text style={[ui.label, styles.shrink, checked && strike && styles.strike]}>{title}</Text>
    </TouchableOpacity>
  );
}

function confirmRemoval(title: string, remove: () => void) {
  Alert.alert(title, "Восстановить удалённое не получится.", [
    { text: "Отмена", style: "cancel" },
    { text: "Удалить", style: "destructive", onPress: remove },
  ]);
}

function openGift(url: string) {
  if (!/^https?:\/\/\S+$/i.test(url)) return;
  Alert.alert("Перейти на сайт?", url, [
    { text: "Отмена", style: "cancel" },
    { text: "Открыть", onPress: () => { void Linking.openURL(url).catch(() => Alert.alert("Не удалось открыть ссылку")); } },
  ]);
}

type EditorProps<T> = { path: string; entry?: T; close: () => void; reload: () => void };

function WishEditor({ path, entry, close, reload }: EditorProps<Wish>) {
  const [title, setTitle] = useState(entry?.title ?? "");
  const [url, setUrl] = useState(entry?.url ?? "");
  const [price, setPrice] = useState(String(entry?.price_estimate ?? ""));
  const [comment, setComment] = useState(entry?.comment ?? "");
  const [priority, setPriority] = useState<Wish["priority"]>(entry?.priority ?? "normal");
  const [received, setReceived] = useState(!!entry?.is_received);
  const { busy, run } = useFamilyAction(reload);
  const dirty = title !== (entry?.title ?? "") || url !== (entry?.url ?? "") ||
    price !== String(entry?.price_estimate ?? "") || comment !== (entry?.comment ?? "") ||
    priority !== (entry?.priority ?? "normal") || received !== !!entry?.is_received;
  function save() {
    const amount = price.replace(/\s/g, "").replace(",", ".");
    if (amount && !/^\d{1,10}(\.\d{1,2})?$/.test(amount)) {
      return Alert.alert("Проверьте цену", "Введите сумму цифрами, например 2500 или 99,50.");
    }
    if (url.trim() && !/^https?:\/\/\S+$/i.test(url.trim())) {
      return Alert.alert("Проверьте ссылку", "Она должна начинаться с https:// или http://");
    }
    const body = {
      title: title.trim(), priority, price_estimate: amount || null, url: url.trim() || null,
      comment: comment.trim() || null, is_received: received,
    };
    void run(() => entry ? client.put(`${path}/${entry.id}`, body) : client.post(path, body), close);
  }
  return (
    <EditModal title={entry ? "Изменить желание" : "Новое желание"} onClose={close} dirty={dirty} busy={busy}>
      <View style={ui.field}>
        <Text style={ui.label}>Что вам подарить?</Text>
        <TextInput style={ui.input} accessibilityLabel="Название подарка" value={title}
          editable={!busy} maxLength={200} onChangeText={setTitle} />
      </View>
      <Text style={ui.text}>Остальные поля можно пропустить.</Text>
      <View style={ui.field}>
        <Text style={ui.label}>Примерная цена</Text>
        <TextInput style={ui.input} accessibilityLabel="Примерная цена" value={price} editable={!busy}
          keyboardType="decimal-pad" maxLength={20} onChangeText={setPrice} />
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Ссылка на товар</Text>
        <TextInput style={ui.input} accessibilityLabel="Ссылка на товар" value={url} editable={!busy}
          maxLength={2083} autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={setUrl} />
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Комментарий</Text>
        <TextInput style={[ui.input, ui.multiline]} accessibilityLabel="Комментарий" value={comment}
          multiline editable={!busy} maxLength={2000} onChangeText={setComment} />
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Приоритет</Text>
        <View style={ui.choices}>
          {(["high", "normal", "low"] as const).map(value => (
            <Choice key={value} label={priorities[value]} selected={priority === value}
              disabled={busy} onPress={() => setPriority(value)} />
          ))}
        </View>
      </View>
      <Checkbox checked={received} title="Подарок получен" disabled={busy} onPress={() => setReceived(!received)} />
      <ActionButton label="Сохранить" disabled={busy || !title.trim()} onPress={save} />
      {entry && <ActionButton danger label="Удалить желание" disabled={busy}
        onPress={() => confirmRemoval("Удалить желание?", () => run(() => client.delete(`${path}/${entry.id}`), close))} />}
    </EditModal>
  );
}

function Gifts({ path, memberId, me, name, revision }: {
  path: string; memberId: string; me: string; name: Names; revision: number;
}) {
  const [editor, setEditor] = useState<{ entry?: Wish }>();
  const wishes = useFamilyResource<Wish[]>(`${path}?member_id=${memberId}`);
  const { busy, run } = useFamilyAction(wishes.reload);
  useRefresh(revision, wishes.reload);
  return (
    <>
      {me === memberId && (
        <>
          <Text style={ui.text}>Семья увидит ваши желания. Кто выбрал подарок, останется для вас сюрпризом.</Text>
          <ActionButton label="Добавить желание" onPress={() => setEditor({})} />
        </>
      )}
      <FamilyResourceStatus {...wishes} />
      {wishes.data?.length === 0 && <Text style={ui.text}>В списке пока нет желаний.</Text>}
      {wishes.data?.map(item => {
        const mine = item.owner_id === me;
        const reserved = !mine && item.reserved_by_user_id === me;
        const reservation = `${path}/${item.id}/reserve`;
        return (
          <View key={item.id} style={[ui.row, styles.card]}>
            <Text style={ui.title}>{item.title}</Text>
            <Text style={ui.text}>
              Приоритет · {priorities[item.priority]}
              {item.price_estimate != null && ` · Примерно ${Number(item.price_estimate).toLocaleString("ru-RU")}`}
            </Text>
            {!!item.comment && <Text style={ui.text}>{item.comment}</Text>}
            {!!item.url && <ActionButton secondary label="Посмотреть товар" onPress={() => openGift(item.url!)} />}
            {item.is_received && <Text style={ui.label}>Подарок получен</Text>}
            {mine ? (
              <ActionButton secondary label="Изменить" accessibilityLabel={`Изменить желание ${item.title}`}
                onPress={() => setEditor({ entry: item })} />
            ) : (
              <>
                {item.is_reserved && <Text style={ui.label}>Забронировано · {name(item.reserved_by_user_id)}</Text>}
                {(reserved || (!item.is_received && !item.is_reserved)) && (
                  <ActionButton disabled={busy} label={reserved ? "Отменить бронь" : "Я подарю"} secondary={reserved}
                    onPress={() => run(() => reserved ? client.delete(reservation) : client.post(reservation))} />
                )}
              </>
            )}
          </View>
        );
      })}
      {editor && <WishEditor path={path} entry={editor.entry} close={() => setEditor(undefined)} reload={wishes.reload} />}
    </>
  );
}

function ShoppingEditor({ path, entry, close, reload, onSelect }: EditorProps<Entry> & {
  onSelect?: (id: string) => void;
}) {
  const [title, setTitle] = useState(entry?.title || "");
  const { run, busy } = useFamilyAction(reload);
  const heading = onSelect ? entry ? "Изменить список" : "Новый список" : entry ? "Изменить покупку" : "Добавить покупку";
  const label = onSelect ? "Название списка" : "Что купить?";
  const remove = onSelect ? "Удалить список со всеми покупками?" : "Удалить покупку?";
  const submit = () => run(async () => {
    const body = { title: title.trim() };
    const { data } = entry ? await client.patch<Entry>(`${path}/${entry.id}`, body) : await client.post<Entry>(path, body);
    onSelect?.(data.id);
  }, close);

  return (
    <EditModal title={heading} onClose={close} busy={busy} dirty={title !== (entry?.title ?? "")}>
      <View style={ui.field}>
        <Text style={ui.label}>{label}</Text>
        <TextInput style={ui.input} accessibilityLabel={label} value={title} editable={!busy} autoFocus
          maxLength={200} onChangeText={setTitle} onSubmitEditing={() => { if (title.trim()) void submit(); }} />
      </View>
      <ActionButton label="Сохранить" disabled={busy || !title.trim()} onPress={submit} />
      {entry && <ActionButton danger label={onSelect ? "Удалить список" : "Удалить покупку"} disabled={busy}
        onPress={() => confirmRemoval(remove, () => run(() => client.delete(`${path}/${entry.id}`), close))} />}
    </EditModal>
  );
}

// GET решает, какие пункты ещё существуют. Старый снимок не отменяет более свежую отметку.
export function mergeItems(previous: Item[] | undefined, incoming: Item[]) {
  const known = new Map(previous?.map(item => [item.id, item]));
  return incoming.map(item => {
    const current = known.get(item.id);
    return current && current.version > item.version ? current : item;
  });
}

function useRefresh(revision: number, reload: () => void) {
  useEffect(() => { if (revision) reload(); }, [revision, reload]);
}

function Purchases({ path, name, revision }: { path: string; name: Names; revision: number }) {
  const purchases = useFamilyResource<Item[]>(path, mergeItems);
  const [editor, setEditor] = useState<{ entry?: Entry }>();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  useRefresh(revision, purchases.reload);
  useFamilyEvent(event => { if (event.type === "shopping_lists_changed") purchases.reload(); });

  async function toggle(item: Item) {
    const next = !item.is_purchased;
    setPending(previous => ({ ...previous, [item.id]: next }));
    try {
      const { data } = await client.put<Item>(`${path}/${item.id}/purchase`, { is_purchased: next });
      purchases.update(items => items.map(row => row.id === data.id && row.version < data.version ? data : row));
    } catch {
      purchases.reload();
      Alert.alert("Не удалось изменить отметку", "Проверьте подключение к интернету и попробуйте ещё раз.");
    } finally {
      setPending(previous => {
        const updated = { ...previous };
        delete updated[item.id];
        return updated;
      });
    }
  }

  return (
    <>
      <ActionButton label="Добавить покупку" onPress={() => setEditor({})} />
      <FamilyResourceStatus {...purchases} />
      {purchases.data?.length === 0 && <Text style={ui.text}>В этом списке пока нет покупок.</Text>}
      {purchases.data?.map(item => {
        const checked = pending[item.id] ?? item.is_purchased;
        return (
          <View key={item.id} style={ui.row}>
            <View style={styles.line}>
              <Checkbox checked={checked} strike title={item.title} disabled={pending[item.id] !== undefined}
                onPress={() => toggle(item)} />
              <IconButton icon="pencil-outline" label={`Изменить покупку ${item.title}`}
                caption="Изменить" onPress={() => setEditor({ entry: item })} />
            </View>
            <Text style={ui.text}>
              Добавлено · {name(item.added_by_user_id)}
              {checked && item.is_purchased && ` · Куплено · ${name(item.purchased_by_user_id)}`}
            </Text>
          </View>
        );
      })}
      {editor && <ShoppingEditor path={path} entry={editor.entry} close={() => setEditor(undefined)} reload={purchases.reload} />}
    </>
  );
}

function Shopping({ path, name, revision }: { path: string; name: Names; revision: number }) {
  const lists = useFamilyResource<Entry[]>(path);
  const [selectedId, select] = useState<string>();
  const [editor, setEditor] = useState<{ entry?: Entry }>();
  useRefresh(revision, lists.reload);
  useFamilyEvent(event => { if (event.type === "shopping_lists_changed") lists.reload(); });
  const selected = lists.data?.find(list => list.id === selectedId) ?? lists.data?.[0];
  return (
    <>
      <FamilyResourceStatus {...lists} />
      {lists.data?.length === 0 && <Text style={ui.text}>Создайте общий список. Каждый в семье сможет отмечать покупки.</Text>}
      <View style={ui.choices}>
        {lists.data?.map(list => (
          <Choice key={list.id} label={list.title} selected={list.id === selected?.id} onPress={() => select(list.id)} />
        ))}
      </View>
      <View style={ui.choices}>
        <ActionButton label="Новый список" secondary={!!selected} onPress={() => setEditor({})} />
        {selected && <ActionButton label="Изменить список" secondary onPress={() => setEditor({ entry: selected })} />}
      </View>
      {selected && <Purchases key={selected.id} path={`${path}/${selected.id}/items`} name={name} revision={revision} />}
      {editor && <ShoppingEditor path={path} entry={editor.entry} close={() => setEditor(undefined)}
        reload={lists.reload} onSelect={select} />}
    </>
  );
}

function Plans({ path, me }: { path: string; me: string }) {
  const family = useFamilyResource<FamilyDetail>(path);
  const [shopping, setShopping] = useState(false);
  const [selected, select] = useState(me);
  const [revision, refresh] = useState(0);
  const members = family.data?.members.filter(member => !member.is_banned && member.user_id !== me) ?? [];
  const memberId = members.some(member => member.user_id === selected) ? selected : me;
  const name = (id: string | null) => id === me ? "Вы" : members.find(member => member.user_id === id)?.display_name || "Участник семьи";
  return (
    <ScrollView contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={!!family.data && family.loading}
        onRefresh={() => { family.reload(); refresh(value => value + 1); }} />}>
      <View style={ui.choices}>
        <Choice label="Подарки" selected={!shopping} onPress={() => setShopping(false)} />
        <Choice label="Покупки" selected={shopping} onPress={() => setShopping(true)} />
      </View>
      <FamilyResourceStatus {...family} />
      {shopping ? (
        <Shopping path={path + "/shopping-lists"} revision={revision} name={name} />
      ) : (
        <>
          <Text style={ui.label}>Чьи желания показать?</Text>
          <View style={ui.choices}>
            <Choice label="Мои желания" selected={memberId === me} onPress={() => select(me)} />
            {members.map(member => (
              <Choice key={member.user_id} label={member.display_name} selected={memberId === member.user_id}
                onPress={() => select(member.user_id)} />
            ))}
          </View>
          <Gifts key={memberId} path={path + "/wishlists"} me={me} memberId={memberId} name={name} revision={revision} />
        </>
      )}
    </ScrollView>
  );
}

export default function WishlistsScreen() {
  const navigation = useNavigation();
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const id = currentFamily?.family_id;
  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Подарки и покупки" onClose={navigation.goBack} />
      {id && user && <Plans key={id + user.id} path={`/families/${id}`} me={user.id} />}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  checkbox: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48, flexGrow: 1, flexShrink: 1 },
  shrink: { flexShrink: 1 },
  strike: { textDecorationLine: "line-through", color: colors.textSecondary },
  card: { gap: spacing.sm },
}));
