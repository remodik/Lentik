import React, { useEffect, useState } from "react";
import { Alert, Linking, RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import { apiErrorMessage } from "../api/errors";
import { allowed, familyPermission } from "../api/familySettings";
import { useFamily } from "../context/FamilyContext";
import { ActionButton, EditModal, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { Field } from "../components/SettingsFields";
import RoomAccess from "../components/RoomAccess";
import RoomEditor, { type Room } from "../components/RoomEditor";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import UserAvatar from "../components/UserAvatar";
import { useFamilyResource } from "../hooks/useFamilyResource";
import { useFamilyDetails } from "../hooks/useFamilyDetails";
import { useFamilyEvent } from "../hooks/useFamilyEvent";
import { colors } from "../theme";

type Post = {
  id: string; author_id: string | null; created_at: string; text: string; media_urls: string[] | null;
};

function Publication({ path, close, published }: { path: string; close: () => void; published: () => void }) {
  const [text, setText] = useState("");
  const [links, setLinks] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    const urls = links.trim().split(/\s+/).filter(Boolean);
    if (urls.some(url => !/^https?:\/\//i.test(url))) return setError("Ссылка должна начинаться с https:// или http://");
    setBusy(true);
    try {
      await client.post(path, { text: text.trim(), media_urls: urls });
      published();
    } catch (e) { setError(apiErrorMessage(e, "Не удалось опубликовать. Попробуйте ещё раз.")); }
    finally { setBusy(false); }
  }
  return <EditModal title="Новая публикация" busy={busy} dirty={!!(text || links)} onClose={close}>
    <Field label="Текст" multiline maxLength={10000} value={text} onChangeText={setText} />
    <Field label="Ссылки, если нужны" hint="Каждая ссылка с новой строки" multiline value={links} onChangeText={setLinks} autoCapitalize="none" />
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <ActionButton label="Опубликовать" disabled={busy || !text.trim()} onPress={() => void submit()} />
  </EditModal>;
}

function Posts({ path, id, write, family }: {
  path: string; id: string; write: boolean; family: ReturnType<typeof useFamilyDetails>["detail"];
}) {
  const state = useFamilyResource<Post[]>(path + "?limit=50");
  const [older, setOlder] = useState<Post[]>([]);
  const [more, setMore] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [posting, setPosting] = useState(false);
  useEffect(() => { setOlder([]); setMore(state.data?.length === 50); }, [state.data]);
  useFamilyEvent(e => {
    if ((e.type === "channel_post" && e.channel_id === id) || e.type === "permissions_changed") state.reload();
  });
  async function loadOlder() {
    const offset = (state.data?.length ?? 0) + older.length;
    setFetching(true);
    try {
      const { data } = await client.get<Post[]>(path, { params: { limit: 50, offset } });
      setOlder(previous => [...previous, ...data]);
      setMore(data.length === 50);
    } catch { Alert.alert("Не удалось загрузить публикации", "Попробуйте ещё раз."); }
    finally { setFetching(false); }
  }
  const posts = [...new Map([...(state.data ?? []), ...older].map(p => [p.id, p])).values()];
  return <>
    <FamilyResourceStatus {...state} />
    {write && !!state.data && <ActionButton label="Написать в канал" onPress={() => setPosting(true)} />}
    {!state.data?.length && !state.loading && !state.error && <Text style={ui.text}>В этом канале ещё нет публикаций.</Text>}
    {!!state.data && posts.map(post => {
      const author = family?.members.find(m => m.user_id === post.author_id);
      const name = author?.display_name || "Участник";
      return <View style={ui.row} key={post.id}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <UserAvatar name={name} url={author?.avatar_url} />
          <View style={{ flex: 1 }}>
            <Text style={ui.label}>{name}</Text>
            <Text style={ui.text}>{new Date(post.created_at).toLocaleString("ru-RU")}</Text>
          </View>
        </View>
        <Text style={ui.text} selectable>{post.text}</Text>
        {post.media_urls?.filter(url => /^https?:\/\//i.test(url)).map((url, i) =>
          <TouchableOpacity key={i} accessibilityRole="link" style={{ minHeight: 48, justifyContent: "center" }}
            onPress={() => void Linking.openURL(url).catch(() => Alert.alert("Не удалось открыть ссылку"))}>
            <Text style={[ui.text, { color: colors.primaryDark, textDecorationLine: "underline" }]}>{url}</Text>
          </TouchableOpacity>)}
      </View>;
    })}
    {more && !!state.data && <ActionButton label="Предыдущие публикации" secondary disabled={fetching} onPress={() => void loadOlder()} />}
    {posting && <Publication path={path} close={() => setPosting(false)} published={() => { setPosting(false); state.reload(); }} />}
  </>;
}

export default function ChannelsScreen() {
  const { currentFamily } = useFamily();
  const navigation = useNavigation();
  const familyId = currentFamily!.family_id;
  const { detail, rights } = useFamilyDetails(familyId);
  const path = "/families/" + familyId + "/channels";
  const state = useFamilyResource<Room[]>(path);
  const [selected, setSelected] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const room = state.data?.find(r => r.id === selected);
  const manage = !!rights && allowed(rights, 2 ** 10);
  const manageAccess = !!rights && allowed(rights, familyPermission.roles);
  const write = !!room && !!rights && allowed({ ...rights, base: rights.channels?.[room.id] ?? rights.base }, 2 ** 2);
  useFamilyEvent(event => {
    if (["permissions_changed", "channel_settings_updated"].includes(event.type)) state.reload();
  });
  return <SafeAreaView style={ui.safe}>
    <ScreenHeader title={room?.name || "Каналы"} onClose={() => room ? setSelected(undefined) : navigation.goBack()} />
    <ScrollView key={room?.id || "all"} contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={state.loading} onRefresh={() => {
        state.reload(); setRevision(n => n + 1);
      }} />}>
      <FamilyResourceStatus {...state} />
      {room ? <RoomAccess room={room} inline back={() => setSelected(undefined)}>
        {!!room.description && <Text style={ui.text}>{room.description}</Text>}
        {(manage || manageAccess) && <ActionButton secondary label={manage ? "Настроить канал" : "Настроить доступ"} onPress={() => setEditing(true)} />}
        <Posts key={revision} path={path + "/" + room.id + "/posts"} id={room.id} write={write} family={detail} />
      </RoomAccess> : <>
        <Text style={ui.text}>Новости и объявления семьи</Text>
        {manage && <ActionButton label="Создать канал" onPress={() => setEditing(true)} />}
        {state.data?.length === 0 && <Text style={ui.text}>Каналов пока нет.</Text>}
        {state.data?.map(item => <TouchableOpacity key={item.id} accessibilityRole="button"
          style={[ui.row, { flexDirection: "row", alignItems: "center" }]} onPress={() => setSelected(item.id)}>
          <View style={{ flex: 1 }}>
            <Text style={ui.title}>{item.name}{item.is_18plus && " · 18+"}</Text>
            {!item.is_18plus && !!item.description && <Text numberOfLines={2} style={ui.text}>{item.description}</Text>}
          </View>
          <Ionicons name="chevron-forward" size={22} color={colors.primary} />
        </TouchableOpacity>)}
      </>}
    </ScrollView>
    {editing && <RoomEditor kind="channels" accessOnly={!manage} room={room} onClose={() => setEditing(false)}
      saved={updated => { setEditing(false); setSelected(updated?.id); state.reload(); }} />}
  </SafeAreaView>;
}
