import React, { useState } from "react";
import { useFamilyList } from "../hooks/useFamilyList";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import NoteBody from "../components/NoteBody";
import {
  ActivityIndicator, Alert, FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { createNote, deleteNote, listNotes, updateNote, type Note } from "../api/notes";
import { apiErrorMessage } from "../api/errors";
import {
  ActionButton, Choice, EditModal, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import type { RootStackParamList } from "../navigation/types";
import { themedStyles, colors, fontSize, spacing } from "../theme";

type Props = NativeStackScreenProps<RootStackParamList, "Notes">;
type EditorMode = "new" | "view" | "edit";

async function loadNotes(familyId: string, signal: AbortSignal) {
  return (await listNotes(familyId, signal)).data;
}

// Ограничиваем объём текста ещё до отрисовки карточки. В редактор передаём оригинал.
function notePreview(content: string) {
  return content.slice(0, 320)
    .replace(/^\s*(?:#{1,6}|>|[-+*])\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*?)([^*]+)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ").trim();
}

export default function NotesScreen({ navigation }: Props) {
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const canManageOthers = useFamilyManagement("notes");
  const familyId = currentFamily?.family_id;
  const { items, setItems, loading, error, reload } = useFamilyList(
    familyId, loadNotes, "Не удалось загрузить заметки",
  );
  const [mode, setMode] = useState<EditorMode | null>(null);
  const [selected, setSelected] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [personal, setPersonal] = useState(true);
  const [busy, setBusy] = useState(false);

  const open = (note: Note | null) => {
    setSelected(note);
    setTitle(note?.title ?? "");
    setContent(note?.content ?? "");
    setPersonal(note?.is_personal ?? true);
    setMode(note ? "view" : "new");
  };

  const canChangeVisibility = !selected || selected.author_id === user?.id;
  const canEdit = canChangeVisibility || (canManageOthers && !selected?.is_personal);
  const dirty = mode !== "view" && (
    title !== (selected?.title ?? "") || content !== (selected?.content ?? "") ||
    personal !== (selected?.is_personal ?? true)
  );
  const save = async () => {
    if (!familyId || !title.trim() || busy || !canEdit) return;
    setBusy(true);
    const payload = { title: title.trim(), content };
    const changes = canChangeVisibility ? { ...payload, is_personal: personal } : payload;
    try {
      const { data } = selected
        ? await updateNote(selected.id, changes)
        : await createNote(familyId, { ...payload, is_personal: personal });
      setItems((notes) => [data, ...notes.filter((note) => note.id !== data.id)]);
      open(data);
      reload();
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось сохранить заметку"));
    } finally {
      setBusy(false);
    }
  };

  const remove = (note: Note) => {
    Alert.alert("Удалить заметку?", note.title, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить", style: "destructive",
        onPress: async () => {
          setBusy(true);
          try {
            await deleteNote(note.id);
            setMode(null);
            setItems((notes) => notes.filter((item) => item.id !== note.id));
            reload();
          } catch (err) {
            Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось удалить заметку"));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const close = () => {
    if (mode === "edit" && selected) open(selected);
    else setMode(null);
  };

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader
        title="Заметки"
        onClose={navigation.goBack}
        action={<IconButton icon="add" caption="Добавить" label="Добавить заметку" onPress={() => open(null)} />}
      />
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.list}
        onRefresh={reload}
        refreshing={loading && items.length > 0}
        ListHeaderComponent={error ? (
          <View style={ui.field}>
            <Text accessibilityRole="alert" style={ui.error}>{error}</Text>
            <ActionButton label="Повторить" onPress={reload} />
          </View>
        ) : null}
        ListEmptyComponent={loading ? <ActivityIndicator accessibilityLabel="Загрузка заметок" color={colors.primary} /> : error ? null : (
          <View style={ui.row}>
            <Text style={ui.title}>Заметок пока нет</Text>
            <Text style={ui.text}>Нажмите «Добавить», чтобы сделать запись для себя или всей семьи.</Text>
          </View>
        )}
        renderItem={({ item }) => (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${item.title}. ${item.is_personal ? "Видно только вам" : "Видно всей семье"}`}
            style={ui.row} onPress={() => open(item)}
          >
            <Text style={ui.title}>{item.title}</Text>
            {item.content ? <Text style={ui.text} numberOfLines={2}>{notePreview(item.content)}</Text> : null}
            <Text style={styles.audience}>{item.is_personal ? "Только я" : "Вся семья"}</Text>
          </TouchableOpacity>
        )}
      />
      {mode ? (
        <EditModal
          title={mode === "new" ? "Новая заметка" : mode === "edit" ? "Правка заметки" : "Заметка"}
          onClose={close} dirty={dirty} busy={busy}
        >
          {mode === "view" && selected ? (
            <>
              <Text accessibilityRole="header" style={ui.title}>{selected.title}</Text>
              <Text style={styles.audience}>{selected.is_personal ? "Видно только вам" : "Видно всей семье"}</Text>
              {selected.content ? <NoteBody content={selected.content} /> : null}
              {canEdit && (
                <>
                  <ActionButton label="Редактировать" onPress={() => setMode("edit")} disabled={busy} />
                  <ActionButton label="Удалить" danger onPress={() => remove(selected)} disabled={busy} />
                </>
              )}
            </>
          ) : (
            <>
              <View style={ui.field}>
                <Text style={ui.label}>Название</Text>
                <TextInput
                  accessibilityLabel="Название" style={ui.input} value={title} onChangeText={setTitle}
                  maxLength={200} editable={!busy}
                />
              </View>
              <View style={ui.field}>
                <Text style={ui.label}>Текст заметки</Text>
                <TextInput
                  accessibilityLabel="Текст заметки" style={[ui.input, ui.multiline]}
                  value={content} onChangeText={setContent} multiline maxLength={50000} editable={!busy}
                />
              </View>
              {canChangeVisibility ? (
                <View style={ui.field}>
                  <Text style={ui.label}>Кто увидит заметку?</Text>
                  <View accessibilityRole="radiogroup" style={ui.choices}>
                    <Choice label="Только я" selected={personal} onPress={() => setPersonal(true)} disabled={busy} />
                    <Choice label="Вся семья" selected={!personal} onPress={() => setPersonal(false)} disabled={busy} />
                  </View>
                </View>
              ) : <Text style={styles.audience}>Видно всей семье</Text>}
              <ActionButton
                label={busy ? "Сохранение…" : personal ? "Сохранить для себя" : "Сохранить для семьи"}
                onPress={save} disabled={busy || !title.trim()}
              />
            </>
          )}
        </EditModal>
      ) : null}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  audience: { color: colors.primaryDark, fontSize: fontSize.base, fontWeight: "600", marginTop: spacing.xs },
}));
