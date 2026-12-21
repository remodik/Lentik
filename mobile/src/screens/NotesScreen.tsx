import React, { useEffect, useState } from "react";
import {
  ActivityIndicator, Alert, FlatList, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { createNote, deleteNote, listNotes, updateNote, type Note } from "../api/notes";
import { apiErrorMessage } from "../api/errors";
import {
  ActionButton, EditModal, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import type { RootStackParamList } from "../navigation/types";
import { colors, spacing } from "../theme";

type Props = NativeStackScreenProps<RootStackParamList, "Notes">;
type EditorMode = "new" | "view" | "edit";

export default function NotesScreen({ navigation }: Props) {
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const familyId = currentFamily?.family_id;
  const [items, setItems] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<EditorMode | null>(null);
  const [selected, setSelected] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [personal, setPersonal] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = () => setRevision((value) => value + 1);

  useEffect(() => {
    if (!familyId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void listNotes(familyId, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) setItems(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, "Не удалось загрузить заметки"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [familyId, revision]);

  const open = (note: Note | null) => {
    setSelected(note);
    setTitle(note?.title ?? "");
    setContent(note?.content ?? "");
    setPersonal(note?.is_personal ?? false);
    setMode(note ? "view" : "new");
  };

  const canChangeVisibility = !selected || selected.author_id === user?.id;
  const save = async () => {
    if (!familyId || !title.trim() || busy) return;
    setBusy(true);
    const payload = { title: title.trim(), content };
    const changes = canChangeVisibility ? { ...payload, is_personal: personal } : payload;
    try {
      if (selected) {
        const { data } = await updateNote(selected.id, changes);
        open(data);
      } else {
        const { data } = await createNote(familyId, { ...payload, is_personal: personal });
        open(data);
      }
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
    if (busy) return;
    if (mode === "edit" && selected) open(selected);
    else setMode(null);
  };

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader
        title="Заметки"
        onClose={navigation.goBack}
        action={<IconButton icon="add" label="Добавить заметку" onPress={() => open(null)} />}
      />
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.list}
        onRefresh={reload}
        refreshing={loading}
        ListHeaderComponent={error ? (
          <View style={styles.error}>
            <Text style={ui.text}>{error}</Text>
            <ActionButton label="Повторить" onPress={reload} />
          </View>
        ) : null}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} /> : error ? null : (
          <Text style={ui.text}>Заметок пока нет</Text>
        )}
        renderItem={({ item }) => (
          <TouchableOpacity accessibilityRole="button" style={ui.row} onPress={() => open(item)}>
            <Text style={ui.title}>{item.title}</Text>
            {item.content ? <Text style={ui.text} numberOfLines={2}>{item.content}</Text> : null}
            {item.is_personal ? <Text style={ui.text}>Личная</Text> : null}
          </TouchableOpacity>
        )}
      />
      {mode ? (
        <EditModal title={mode === "new" ? "Новая заметка" : mode === "edit" ? "Редактирование" : "Заметка"} onClose={close}>
          {mode === "view" && selected ? (
            <>
              <Text accessibilityRole="header" style={ui.title}>{selected.title}</Text>
              {selected.content ? <Text selectable style={ui.text}>{selected.content}</Text> : null}
              <Text style={ui.text}>{selected.is_personal ? "Личная заметка" : "Доступна семье"}</Text>
              <ActionButton label="Редактировать" onPress={() => setMode("edit")} disabled={busy} />
              <ActionButton label="Удалить" danger onPress={() => remove(selected)} disabled={busy} />
            </>
          ) : (
            <>
              <Text style={ui.label}>Название</Text>
              <TextInput
                accessibilityLabel="Название" style={ui.input} value={title} onChangeText={setTitle}
                maxLength={200} editable={!busy}
              />
              <Text style={ui.label}>Текст заметки</Text>
              <TextInput
                accessibilityLabel="Текст заметки" style={[ui.input, ui.multiline]}
                value={content} onChangeText={setContent} multiline maxLength={50000} editable={!busy}
              />
              {canChangeVisibility ? (
                <View style={styles.visibility}>
                  <Text style={ui.label}>Личная заметка</Text>
                  <Switch accessibilityLabel="Личная заметка" value={personal} onValueChange={setPersonal} disabled={busy} />
                </View>
              ) : null}
              <ActionButton label={busy ? "Сохранение…" : "Сохранить"} onPress={save} disabled={busy || !title.trim()} />
            </>
          )}
        </EditModal>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  visibility: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  error: { gap: spacing.sm },
});
