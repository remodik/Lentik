import React, { useCallback, useEffect, useRef, useState } from "react";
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

function Posts({ channelsPath, room, read, write, family, updateRooms }: {
  channelsPath: string; room: Room; read: boolean; write: boolean; family: ReturnType<typeof useFamilyDetails>["detail"];
  updateRooms: (apply: (rooms: Room[]) => Room[]) => void;
}) {
  const path = channelsPath + "/" + room.id + "/posts";
  const [posts, setPosts] = useState<Post[]>([]);
  const [more, setMore] = useState(false);
  const [fetching, setFetching] = useState(read);
  const [error, setError] = useState("");
  const [posting, setPosting] = useState(false);
  const pending = useRef<AbortController>();
  const load = useCallback(async (offset = 0) => {
    if (!read) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const { signal } = request;
    setFetching(true);
    setError("");
    try {
      const { data } = await client.get<Post[]>(path, { params: { limit: 50, offset }, signal });
      if (signal.aborted) return;
      // API не присылает отдельное событие о смене 18+. Проверяем канал после
      // загрузки страницы, чтобы не показать её до подтверждения в RoomAccess.
      const { data: rooms } = await client.get<Room[]>(channelsPath, { signal });
      if (signal.aborted) return;
      const current = rooms.find(item => item.id === room.id);
      if (!current || current.is_18plus !== room.is_18plus) {
        updateRooms(() => rooms);
        return;
      }
      setPosts(previous => offset ? [...new Map([...previous, ...data].map(post => [post.id, post])).values()] : data);
      setMore(data.length === 50);
    } catch (e) {
      if (signal.aborted) return;
      setPosts([]);
      setMore(false);
      setError(apiErrorMessage(e, "Не удалось загрузить публикации. Попробуйте ещё раз."));
    } finally {
      if (!signal.aborted) setFetching(false);
    }
  }, [path, channelsPath, room, read, updateRooms]);
  useEffect(() => {
    void load();
    return () => pending.current?.abort();
  }, [load]);
  useFamilyEvent(e => {
    if (e.type === "channel_post" && e.channel_id === room.id) void load();
  });
  return <>
    {write && <ActionButton label="Написать в канал" onPress={() => setPosting(true)} />}
    {!read ? <Text style={ui.text}>История публикаций недоступна.</Text> :
      <FamilyResourceStatus data={posts.length || undefined} loading={fetching} error={error} reload={() => void load()} />}
    {read && !posts.length && !fetching && !error && <Text style={ui.text}>В этом канале ещё нет публикаций.</Text>}
    {read && posts.map(post => {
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
    {read && more && <ActionButton label="Предыдущие публикации" secondary disabled={fetching} onPress={() => void load(posts.length)} />}
    {write && posting && <Publication path={path} close={() => setPosting(false)} published={() => {
      setPosting(false);
      if (!pending.current?.signal.aborted) void load();
    }} />}
  </>;
}

export default function ChannelsScreen() {
  const { currentFamily } = useFamily();
  const navigation = useNavigation();
  const familyId = currentFamily!.family_id;
  const { detail, rights, loading, reload } = useFamilyDetails(familyId);
  const path = "/families/" + familyId + "/channels";
  const state = useFamilyResource<Room[]>(path);
  const [selected, setSelected] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const room = state.data?.find(r => r.id === selected);
  // Создание и настройка доступа проверяются по правам семьи. Для изменения
  // конкретного канала, чтения и публикации API учитывает ещё и его исключения.
  const create = !!rights && allowed(rights, 2 ** 10);
  const manageAccess = create || (!!rights && allowed(rights, familyPermission.roles));
  const channelRights = room && rights && { ...rights, base: rights.channels?.[room.id] ?? rights.base };
  const can = (bit: number) => !!channelRights && allowed(channelRights, bit);
  const manage = can(2 ** 10);
  const visible = can(1) && (!room?.is_18plus || (!!rights && allowed(rights, 2 ** 16)));
  function refresh() {
    state.reload();
    void reload();
  }
  function closeEditor() {
    setEditing(undefined);
    refresh();
  }
  const editor = <RoomEditor kind="channels" accessOnly={!!room && !manage} canManageAccess={manageAccess}
    room={room} onClose={closeEditor} saved={updated => { setSelected(updated?.id); closeEditor(); }} />;
  useFamilyEvent(event => {
    if (["permissions_changed", "channel_settings_updated"].includes(event.type)) state.reload();
  });
  return <SafeAreaView style={ui.safe}>
    <ScreenHeader title={room?.name || "Каналы"} onClose={() => room ? setSelected(undefined) : navigation.goBack()} />
    <ScrollView key={room?.id || "all"} contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={state.loading} onRefresh={refresh} />}>
      <FamilyResourceStatus {...state} />
      {!rights && <FamilyResourceStatus loading={loading} error={loading ? undefined : "Не удалось проверить права."} reload={refresh} />}
      {room && rights && !visible && <Text style={ui.text}>Нет доступа к этому каналу.</Text>}
      {room && visible && <RoomAccess room={room} inline back={() => setSelected(undefined)}>
        {!!room.description && <Text style={ui.text}>{room.description}</Text>}
        {(manage || manageAccess) && <>
          <ActionButton secondary label={manage ? "Настроить канал" : "Настроить доступ"} onPress={() => setEditing(room.id)} />
          {editing === room.id && editor}
        </>}
        <Posts channelsPath={path} room={room} read={can(2)} write={can(4)} family={detail} updateRooms={state.update} />
      </RoomAccess>}
      {!room && <>
        <Text style={ui.text}>Новости и объявления семьи</Text>
        {create && <ActionButton label="Создать канал" onPress={() => setEditing("new")} />}
        {create && editing === "new" && editor}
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
  </SafeAreaView>;
}
