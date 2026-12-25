import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, FlatList, Image, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  TouchableOpacity, useWindowDimensions, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import AccessibleModal from "../components/AccessibleModal";
import AttachmentView from "../components/AttachmentView";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import {
  ActionButton, Choice, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import client from "../api/client";
import { deleteGalleryItem } from "../api/gallery";
import { attachmentUrl, pickDocuments, pickPhotos } from "../api/attachments";
import { apiErrorMessage } from "../api/errors";
import type { GalleryItem, MessageAttachment } from "../api/types";
import { useFamily } from "../context/FamilyContext";
import { useAuth } from "../context/AuthContext";
import { useFamilyList } from "../hooks/useFamilyList";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import { themedStyles, colors, fontSize, spacing, radius } from "../theme";

const sorts = { newest: "Сначала новые", oldest: "Сначала старые", name: "По названию", size: "По размеру" };
const media = { all: "Все", image: "Только фото", video: "Только видео" };
type Sort = keyof typeof sorts;
type Filter = keyof typeof media;

// Фото, видео и файлы приходят вместе. Ищем во всех страницах, включая ранние загрузки.
async function allItems(familyId: string, signal: AbortSignal) {
  const items = new Map<string, GalleryItem>();
  for (let offset = 0; !signal.aborted; offset += 100) {
    const { data } = await client.get<GalleryItem[]>(`/families/${familyId}/gallery`, {
      signal, params: { limit: 100, offset },
    });
    const previousSize = items.size;
    data.forEach(item => items.set(item.id, item));
    if (data.length < 100 || previousSize === items.size) break;
  }
  return Array.from(items.values());
}

export function filterGallery(items: GalleryItem[], files: boolean, filter: Filter, query: string, sort: Sort) {
  const search = query.trim().toLowerCase();
  return items.filter(item => {
    if (files !== (item.media_type === "file")) return false;
    if (!files && filter !== "all" && item.media_type !== filter) return false;
    return !search || [item.file_name, item.caption, item.uploaded_by_name].some(text => text?.toLowerCase().includes(search));
  }).sort((a, b) => {
    if (sort === "name") return (a.file_name || "").localeCompare(b.file_name || "", "ru");
    if (sort === "size") return (b.file_size || 0) - (a.file_size || 0);
    return (Date.parse(a.created_at) - Date.parse(b.created_at)) * (sort === "newest" ? -1 : 1);
  });
}

function asAttachment(item: GalleryItem): MessageAttachment {
  const name = item.file_name || "Файл";
  return {
    url: item.url, file_name: name, file_size: item.file_size,
    kind: item.media_type === "file" && /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(name) ? "voice" : item.media_type,
    content_type: null,
  };
}

function Details({ item }: { item: GalleryItem }) {
  return (
    <View style={ui.field}>
      {!!item.caption && <Text style={ui.label}>{item.caption}</Text>}
      <Text style={ui.text}>
        {item.uploaded_by_name && `${item.uploaded_by_name} · `}
        {new Date(item.created_at).toLocaleDateString("ru-RU")}
        {!!item.file_size && ` · ${(item.file_size / 1048576).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} МБ`}
      </Text>
    </View>
  );
}

function Thumbnail({ uri, token, video }: { uri?: string | null; token: string; video: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!video && uri && !failed) {
    return <Image source={{ uri, headers: { Authorization: "Bearer " + token } }}
      onError={() => setFailed(true)} style={styles.thumb} resizeMode="cover" />;
  }
  return (
    <View style={[styles.thumb, styles.placeholder]}>
      <Ionicons name={video ? "play-circle" : "image-outline"} size={42} color={colors.primary} />
      <Text style={ui.label}>{video ? "Видео" : failed ? "Нет миниатюры" : "Нет фото"}</Text>
    </View>
  );
}

function Gallery({ id, me, token }: { id: string; me: string; token: string }) {
  const state = useFamilyList(id, allItems, "Не удалось загрузить фотографии и файлы");
  const [files, setFiles] = useState(false);
  const [filters, setFilters] = useState(false);
  const [list, setList] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [progress, setProgress] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [selected, select] = useState<string>();
  const [marked, setMarked] = useState<string[]>();
  const manage = useFamilyManagement("gallery");
  const { width, fontScale } = useWindowDimensions();
  const columns = files || list || width < 270 * fontScale ? 1 : 2;
  const items = useMemo(() => filterGallery(state.items, files, filter, query, sort), [state.items, files, filter, query, sort]);
  const index = items.findIndex(item => item.id === selected);
  const current = items[index];
  const canDelete = (item: GalleryItem) => manage || item.uploaded_by === me;
  const busy = deleting || !!progress;
  const session = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    return () => controller.abort();
  }, [id, me, token]);

  function switchTab(value: boolean) {
    if (files === value) return;
    setFiles(value);
    setQuery("");
    setMarked(undefined);
    setFilter("all");
    setFilters(false);
  }

  async function upload() {
    const signal = session.current?.signal;
    if (!signal || signal.aborted || busy) return;
    setProgress("Выбор…");
    try {
      const uploads = files ? await pickDocuments() : await pickPhotos(true);
      if (signal.aborted || !uploads.length) return;
      const errors = [];
      let saved = 0;
      for (const [i, file] of uploads.entries()) {
        setProgress(`Загрузка · ${i + 1} из ${uploads.length}`);
        if ((file.size || 0) > 50 * 1024 * 1024) {
          errors.push(file.name + " больше 50 МБ");
          continue;
        }
        try {
          const body = new FormData();
          body.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
          const { data } = await client.post<GalleryItem>(`/families/${id}/gallery`, body, {
            signal, headers: { "Content-Type": "multipart/form-data" }, timeout: 120000,
          });
          if (signal.aborted) return;
          if (uploads.length === 1) switchTab(data.media_type === "file");
          saved++;
        } catch (error) {
          if (signal.aborted) return;
          errors.push(file.name + " · " + apiErrorMessage(error, "не удалось загрузить"));
        }
      }
      if (saved) {
        setQuery("");
        setFilter("all");
        setSort("newest");
        state.reload();
      }
      if (errors.length) Alert.alert(`Загружено ${saved} из ${uploads.length}`, errors.join("\n"));
    } catch {
      if (!signal.aborted) Alert.alert("Не удалось выбрать файлы", "Проверьте доступ к файлам в настройках телефона.");
    } finally { if (!signal.aborted) setProgress(""); }
  }

  function remove(ids: string[]) {
    const signal = session.current?.signal;
    if (!signal || signal.aborted) return;
    const targets = state.items.filter(item => ids.includes(item.id) && canDelete(item));
    if (!targets.length || busy) return;
    Alert.alert(targets.length === 1 ? "Удалить файл?" : `Удалить файлы (${targets.length})?`,
      "Они исчезнут у всей семьи. Восстановить их не получится.", [
      { text: "Отмена", style: "cancel" },
      { text: "Удалить", style: "destructive", onPress: async () => {
        if (signal.aborted) return;
        setDeleting(true);
        try {
          if (targets.length === 1) await deleteGalleryItem(id, targets[0].id, signal);
          else await client.post(`/families/${id}/gallery/bulk-delete`, { ids: targets.map(item => item.id) }, { signal });
          if (signal.aborted) return;
          select(undefined);
          setMarked(undefined);
          state.reload();
        } catch (error) {
          if (!signal.aborted) Alert.alert("Не удалось удалить", apiErrorMessage(error, "Попробуйте ещё раз."));
        } finally { if (!signal.aborted) setDeleting(false); }
      } },
    ]);
  }

  function renderItem({ item }: { item: GalleryItem }) {
    const uri = attachmentUrl(item.url);
    const video = item.media_type === "video";
    const title = files ? "Файл" : video ? "Видео" : "Фото";
    const checked = marked?.includes(item.id);
    const disabled = !!marked && !canDelete(item);
    const press = () => {
      if (!marked) select(item.id);
      else if (!disabled) setMarked(checked ? marked.filter(key => key !== item.id) : marked.concat(item.id));
    };
    return (
      <TouchableOpacity style={[styles.cell, columns === 2 && styles.half, disabled && styles.disabled]}
        accessibilityRole={marked ? "checkbox" : "button"}
        accessibilityLabel={`${marked ? "Выбрать" : "Открыть"} · ${title} · ${item.caption || item.file_name || ""} · ${item.uploaded_by_name || ""}`}
        accessibilityState={{ checked, disabled }} disabled={disabled || deleting} onPress={press}>
        {!files && <Thumbnail key={uri || item.id} uri={uri} video={video} token={token} />}
        {columns === 1 ? (
          <View style={styles.info}>
            <Text style={ui.label}>{item.file_name || title}</Text>
            <Details item={item} />
          </View>
        ) : !!item.uploaded_by_name && <Text style={styles.author} numberOfLines={1}>{item.uploaded_by_name}</Text>}
        {marked && !disabled && (
          <View style={styles.mark}>
            <Ionicons name={checked ? "checkbox" : "square-outline"} size={30} color={colors.primaryDark} />
          </View>
        )}
      </TouchableOpacity>
    );
  }

  const header = (
    <View style={ui.field}>
      <View style={ui.choices}>
        <Choice label="Фото и видео" selected={!files} disabled={busy} onPress={() => switchTab(false)} />
        <Choice label="Файлы" selected={files} disabled={busy} onPress={() => switchTab(true)} />
      </View>
      {marked ? (
        <>
          <Text style={ui.text}>Отметьте файлы, которые хотите удалить.</Text>
          <ActionButton danger label={`Удалить выбранные · ${marked.length}`} disabled={busy || !marked.length}
            onPress={() => remove(marked)} />
          <ActionButton secondary label="Отменить выбор" disabled={busy} onPress={() => setMarked(undefined)} />
        </>
      ) : (
        <>
          <ActionButton label={progress || (files ? "Добавить файлы" : "Добавить фото или видео")}
            disabled={busy} onPress={upload} />
          <ActionButton label="Поиск и порядок" expanded={filters} secondary onPress={() => setFilters(!filters)} />
          {filters && (
            <>
              <TextInput value={query} onChangeText={setQuery} accessibilityLabel="Поиск" style={ui.input}
                placeholder="Название, подпись или автор" placeholderTextColor={colors.textMuted} />
              {!files && (
                <View style={ui.choices}>
                  {(Object.keys(media) as Filter[]).map(value => (
                    <Choice key={value} label={media[value]} selected={filter === value} onPress={() => setFilter(value)} />
                  ))}
                  <ActionButton secondary label={list ? "Показать плиткой" : "Показать списком"} onPress={() => setList(!list)} />
                </View>
              )}
              <View style={ui.choices}>
                {(Object.keys(sorts) as Sort[]).map(value => (
                  <Choice key={value} label={sorts[value]} selected={sort === value} onPress={() => setSort(value)} />
                ))}
              </View>
              {items.some(canDelete) && (
                <ActionButton secondary label="Выбрать для удаления" disabled={busy}
                  onPress={() => { setFilters(false); setMarked([]); }} />
              )}
            </>
          )}
          {!filters && (!!query || filter !== "all") && (
            <ActionButton secondary label="Показать всё" onPress={() => { setQuery(""); setFilter("all"); }} />
          )}
        </>
      )}
      <FamilyResourceStatus {...state} data={state.items.length || undefined} />
    </View>
  );

  return (
    <>
      <FlatList key={columns} data={items} keyExtractor={item => item.id} numColumns={columns}
        keyboardShouldPersistTaps="handled" contentContainerStyle={ui.list}
        columnWrapperStyle={columns === 2 ? styles.row : undefined} ListHeaderComponent={header}
        refreshControl={<RefreshControl refreshing={!!state.items.length && state.loading} onRefresh={state.reload} />}
        renderItem={renderItem}
        ListEmptyComponent={!state.loading && !state.error ? (
          <Text style={ui.text}>
            {query || filter !== "all" ? "Ничего не найдено" : files ? "Файлов пока нет" : "Пока нет фотографий и видео"}
          </Text>
        ) : null} />
      {current && (
        <AccessibleModal animationType="fade" onRequestClose={() => select(undefined)}>
          <SafeAreaView style={ui.safe}>
            <ScreenHeader title={`${index + 1} из ${items.length}`} onClose={() => select(undefined)} />
            <AttachmentView key={current.id} attachment={asAttachment(current)} full />
            <ScrollView style={styles.details} contentContainerStyle={ui.list}>
              {current.media_type === "file" && <Text style={ui.title}>{current.file_name}</Text>}
              <Details item={current} />
              <View style={styles.controls}>
                <IconButton icon="chevron-back" label="Предыдущий" disabled={index === 0 || busy} onPress={() => select(items[index - 1].id)} />
                {canDelete(current) && <IconButton danger icon="trash-outline" label="Удалить"
                  disabled={busy} onPress={() => remove([current.id])} />}
                <IconButton icon="chevron-forward" label="Следующий" disabled={index === items.length - 1 || busy}
                  onPress={() => select(items[index + 1].id)} />
              </View>
            </ScrollView>
          </SafeAreaView>
        </AccessibleModal>
      )}
    </>
  );
}

export default function GalleryScreen() {
  const { currentFamily } = useFamily();
  const { token, user } = useAuth();
  const id = currentFamily?.family_id;
  return (
    <SafeAreaView style={ui.safe} edges={["top", "left", "right"]}>
      {id && user && token && <Gallery key={id + user.id} id={id} me={user.id} token={token} />}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  row: { gap: spacing.sm },
  cell: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.md, overflow: "hidden" },
  half: { maxWidth: "50%" },
  thumb: { width: "100%", aspectRatio: 1 },
  placeholder: { backgroundColor: colors.surfaceWarm, alignItems: "center", justifyContent: "center" },
  author: { padding: spacing.sm, fontSize: fontSize.sm, color: colors.text },
  info: { padding: spacing.md, gap: spacing.sm },
  disabled: { opacity: 0.6 },
  mark: { position: "absolute", top: 0, right: 0, backgroundColor: colors.surface, padding: spacing.xs },
  details: { flexGrow: 0, maxHeight: "40%" },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" },
}));
