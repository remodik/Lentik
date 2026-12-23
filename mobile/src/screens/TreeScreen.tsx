import React, { useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import { attachmentUrl } from "../api/attachments";
import type { FamilyDetail, GalleryItem } from "../api/types";
import {
  formatDate, parseDate, relationBody, relativesOf, type Gender, type Relative, type Tree, type TreePerson,
} from "../api/tree";
import {
  ActionButton, Choice, EditModal, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import TreeDiagram from "../components/TreeDiagram";
import UserAvatar from "../components/UserAvatar";
import { useFamily } from "../context/FamilyContext";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import { useFamilyAction, useFamilyResource } from "../hooks/useFamilyResource";
import type { RootStackParamList } from "../navigation/types";
import { themedStyles, colors, spacing } from "../theme";

const genders: Record<Gender, string> = { unknown: "Не указан", male: "Мужской", female: "Женский", other: "Другой" };
const kinds: Record<Relative, string> = { parent: "Родитель", spouse: "Супруг или супруга", child: "Ребёнок" };
type EditorProps = {
  path: string;
  tree: Tree;
  close: () => void;
  saved: (id: string) => void;
};

function GalleryPicker({ familyId, choose }: { familyId: string; choose: (url: string) => void }) {
  const [offset, setOffset] = useState(0);
  const pageSize = 12;
  const gallery = useFamilyResource<GalleryItem[]>(
    `/families/${familyId}/gallery?limit=${pageSize}&offset=${offset}`,
  );
  const photos = gallery.data?.filter(item => item.media_type === "image" && attachmentUrl(item.url));
  return (
    <View style={ui.field}>
      <FamilyResourceStatus {...gallery} />
      {photos?.length === 0 && <Text style={ui.text}>Здесь нет фотографий.</Text>}
      <View style={ui.choices}>
        {photos?.map(photo => (
          <TouchableOpacity key={photo.id} accessibilityRole="button"
            accessibilityLabel={photo.caption || photo.file_name || "Фото от " + new Date(photo.created_at).toLocaleDateString("ru-RU")}
            onPress={() => choose(photo.url)}>
            <UserAvatar name={photo.caption || ""} url={photo.url} size={80} />
          </TouchableOpacity>
        ))}
      </View>
      {offset > 0 && <ActionButton secondary label="Предыдущие фото" onPress={() => setOffset(offset - pageSize)} />}
      {gallery.data?.length === pageSize && <ActionButton secondary label="Следующие фото"
        onPress={() => setOffset(offset + pageSize)} />}
    </View>
  );
}

function PersonEditor({ familyId, path, tree, person, close, saved }: EditorProps & {
  familyId: string; person?: TreePerson;
}) {
  const family = useFamilyResource<FamilyDetail>("/families/" + familyId);
  const [values, setValues] = useState({
    name: person?.display_name ?? "", gender: person?.gender ?? "unknown", bio: person?.bio ?? "",
    birth: formatDate(person?.birth_date ?? null), death: formatDate(person?.death_date ?? null),
    user: person?.user_id ?? null, avatar: person?.avatar_url ?? "",
  });
  const [dirty, setDirty] = useState(false);
  const [pick, setPick] = useState(false);
  const [photo, setPhoto] = useState(false);
  const [gallery, setGallery] = useState(false);
  const [link, setLink] = useState(false);
  const [problem, setProblem] = useState("");
  const { busy, run } = useFamilyAction(() => {});
  const members = family.data?.members.filter(member => !member.is_bot &&
    !tree.persons.some(item => item.id !== person?.id && item.user_id === member.user_id)) ?? [];
  const linked = members.find(member => member.user_id === values.user);
  function change(patch: Partial<typeof values>) {
    setValues({ ...values, ...patch });
    setDirty(true);
    setProblem("");
  }
  function save() {
    const birth = parseDate(values.birth);
    const death = parseDate(values.death);
    if (!values.name.trim()) return setProblem("Укажите имя.");
    if (birth === undefined || death === undefined) return setProblem("Проверьте даты. Пример записи — 04.03.1956.");
    if (birth && death && death < birth) return setProblem("Дата смерти раньше даты рождения.");
    const avatar = values.avatar.trim();
    if (avatar && avatar !== person?.avatar_url && !attachmentUrl(avatar)) {
      return setProblem("Вставьте ссылку на фотографию из Lentik.");
    }
    if (person?.avatar_url && !avatar) {
      return setProblem("Замените фотографию другой. Удаление фотографии из карточки пока недоступно.");
    }
    const body = {
      display_name: values.name.trim(), gender: values.gender, birth_date: birth, death_date: death,
      bio: values.bio.trim(), user_id: values.user, avatar_url: avatar || null,
    };
    void run(async () => {
      const { data } = person
        ? await client.patch<TreePerson>("/tree/persons/" + person.id, {
          ...body, clear_user_link: !values.user, clear_birth_date: !birth, clear_death_date: !death,
        })
        : await client.post<TreePerson>(path + "/persons", body);
      saved(data.id);
    });
  }
  return (
    <EditModal title={person ? "Изменить карточку" : "Добавить человека"} dirty={dirty} busy={busy} onClose={close}>
      <ActionButton secondary expanded={pick} label={linked ? "Профиль · " + linked.display_name
        : values.user ? "Изменить привязку к профилю" : "Выбрать участника семьи"} onPress={() => setPick(!pick)} />
      {pick && (
        <View style={ui.field}>
          <FamilyResourceStatus {...family} />
          <Choice label="Без привязки к профилю" selected={!values.user}
            onPress={() => { change({ user: null }); setPick(false); }} />
          {members.map(member => (
            <Choice key={member.user_id} label={member.display_name + " · @" + member.username}
              selected={values.user === member.user_id} onPress={() => {
                change({
                  user: member.user_id, name: values.name.trim() || member.display_name,
                  birth: values.birth || formatDate(member.birthday), avatar: values.avatar || member.avatar_url || "",
                });
                setPick(false);
              }} />
          ))}
        </View>
      )}
      <Text style={ui.label}>Имя и фамилия</Text>
      <TextInput style={ui.input} accessibilityLabel="Имя и фамилия" maxLength={120} value={values.name}
        onChangeText={name => change({ name })} editable={!busy} />
      <Text style={ui.label}>Пол</Text>
      <View style={ui.choices}>
        {(Object.keys(genders) as Gender[]).map(gender => <Choice key={gender} label={genders[gender]}
          selected={values.gender === gender} onPress={() => change({ gender })} />)}
      </View>
      {(["birth", "death"] as const).map(field => {
        const label = field === "birth" ? "Дата рождения" : "Дата смерти";
        return (
          <View key={field} style={ui.field}>
            <Text style={ui.label}>{label} · если известна</Text>
            <TextInput style={ui.input} accessibilityLabel={label} maxLength={10} value={values[field]}
              onChangeText={value => {
                const digits = value.replace(/\D/g, "").slice(0, 8);
                change({ [field]: [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join(".") });
              }} editable={!busy} keyboardType="number-pad"
              placeholder="ДД.ММ.ГГГГ" placeholderTextColor={colors.textMuted} />
          </View>
        );
      })}
      <Text style={ui.label}>О человеке</Text>
      <TextInput style={[ui.input, ui.multiline]} multiline maxLength={4000} accessibilityLabel="О человеке"
        value={values.bio} onChangeText={bio => change({ bio })} editable={!busy} textAlignVertical="top" />
      <ActionButton secondary expanded={photo} label="Фотография" onPress={() => setPhoto(!photo)} />
      {photo && (
        <View style={ui.field}>
          <UserAvatar name={values.name} url={values.avatar} size={72} />
          {linked?.avatar_url && <ActionButton secondary label="Взять фото из профиля"
            onPress={() => change({ avatar: linked.avatar_url! })} />}
          <ActionButton secondary label="Выбрать из семейной галереи" expanded={gallery}
            onPress={() => setGallery(!gallery)} />
          {gallery && <GalleryPicker familyId={familyId} choose={avatar => { change({ avatar }); setGallery(false); }} />}
          <ActionButton secondary label="Указать ссылку из Lentik" expanded={link} onPress={() => setLink(!link)} />
          {link && <TextInput style={ui.input} accessibilityLabel="Ссылка на фотографию" autoCapitalize="none" maxLength={1024}
            keyboardType="url" value={values.avatar} onChangeText={avatar => change({ avatar })} editable={!busy} />}
        </View>
      )}
      {!!problem && <Text accessibilityRole="alert" style={ui.error}>{problem}</Text>}
      <ActionButton label={busy ? "Сохраняем…" : "Сохранить"} disabled={busy} onPress={save} />
    </EditModal>
  );
}

function RelationEditor({ path, tree, person, close, saved }: EditorProps & { person: TreePerson }) {
  const [kind, setKind] = useState<Relative>("parent");
  const [id, setId] = useState("");
  const [query, setQuery] = useState("");
  const { busy, run } = useFamilyAction(() => {});
  const other = tree.persons.find(item => item.id === id);
  const existing = new Set(relativesOf(tree, person.id).map(r => r.person.id));
  const options = tree.persons.filter(item => item.id !== person.id && !existing.has(item.id)
    && item.display_name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <EditModal title="Добавить родство" dirty={!!id} busy={busy} onClose={close}>
      <Text style={ui.title}>{person.display_name}</Text>
      <Text style={ui.text}>Кого хотите указать для этого человека?</Text>
      {(Object.keys(kinds) as Relative[]).map(key => (
        <Choice key={key} label={kinds[key]} selected={key === kind} onPress={() => setKind(key)} />
      ))}
      <Text style={ui.label}>Выберите человека из древа</Text>
      {other ? (
        <View style={ui.row}>
          <Text style={ui.title}>{kinds[kind]} · {other.display_name}</Text>
          <ActionButton secondary label="Выбрать другого" onPress={() => setId("")} />
          <ActionButton label="Сохранить родство" disabled={busy} onPress={() => void run(
            () => client.post(path + "/relations", relationBody(person.id, id, kind)), () => saved(person.id),
          )} />
        </View>
      ) : (
        <>
          <Search value={query} change={setQuery} />
          {!options.length && <Text style={ui.text}>{query ? "Совпадений нет." :
            "Нет свободных карточек. Сначала добавьте человека в древо."}</Text>}
          {options.map(item => <PersonRow key={item.id} person={item} select={setId} />)}
        </>
      )}
    </EditModal>
  );
}

function Search({ value, change }: { value: string; change: (value: string) => void }) {
  return <TextInput style={ui.input} value={value} onChangeText={change} accessibilityLabel="Поиск по имени"
    placeholder="Поиск по имени" placeholderTextColor={colors.textMuted} clearButtonMode="while-editing" />;
}

function PersonRow({ person, select, role }: { person: TreePerson; select: (id: string) => void; role?: string }) {
  return (
    <TouchableOpacity style={[ui.row, styles.horizontal]} accessibilityRole="button" onPress={() => select(person.id)}>
      <UserAvatar name={person.display_name} url={person.avatar_url} size={48} />
      <View style={styles.flex}>
        {role && <Text style={ui.text}>{role}</Text>}
        <Text style={ui.label}>{person.display_name}</Text>
        {!!person.birth_date && <Text style={ui.text}>{formatDate(person.birth_date)}</Text>}
      </View>
      <Ionicons name="chevron-forward" color={colors.primary} size={22} />
    </TouchableOpacity>
  );
}

export default function TreeScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "Tree">) {
  const { currentFamily } = useFamily();
  const familyId = currentFamily!.family_id;
  const path = "/families/" + familyId + "/tree";
  const resource = useFamilyResource<Tree>(path);
  const tree = resource.data;
  const manage = useFamilyManagement("tree");
  const { busy, run } = useFamilyAction(resource.reload);
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<"new" | "edit" | "link">();
  const [query, setQuery] = useState("");
  const [diagram, setDiagram] = useState(false);
  const [moving, setMoving] = useState<string>();
  const [editLinks, setEditLinks] = useState(false);
  const person = tree?.persons.find(item => item.id === selected);
  const matches = tree?.persons.filter(item => item.display_name.toLowerCase().includes(query.trim().toLowerCase()));
  const relatives = person && tree ? relativesOf(tree, person.id) : [];
  const select = (id?: string) => { setSelected(id); setEditLinks(false); };
  const saved = (id: string) => { setEditor(undefined); resource.reload(); select(id); };
  function remove(linkId?: string) {
    if (!person || !manage) return;
    Alert.alert(linkId ? "Убрать родство?" : "Удалить карточку?",
      linkId ? "Обе карточки останутся в древе." : "Карточка «" + person.display_name + "» и все её связи будут удалены.", [
        { text: "Отмена", style: "cancel" },
        { text: "Удалить", style: "destructive", onPress: () => void run(
          () => client.delete(linkId ? "/tree/relations/" + linkId : "/tree/persons/" + person.id),
          () => { if (!linkId) select(); },
        ) },
      ]);
  }
  function back() {
    if (moving) setMoving(undefined);
    else if (person) select();
    else navigation.goBack();
  }
  const props = tree && { tree, path, saved, close: () => setEditor(undefined) };
  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title={person ? "Карточка" : "Семейное древо"} onClose={back} />
      <ScrollView key={person?.id ?? moving ?? "all"} contentContainerStyle={ui.list} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={resource.loading && !!tree} onRefresh={resource.reload} />}>
        <FamilyResourceStatus {...resource} />
        {tree && person ? (
          <>
            <View style={ui.row}>
              <View style={styles.horizontal}>
                <UserAvatar name={person.display_name} url={person.avatar_url} size={64} />
                <Text style={[ui.title, styles.flex]}>{person.display_name}</Text>
              </View>
              {!!person.user_id && <Text style={ui.text}>Связано с профилем участника</Text>}
              {person.gender !== "unknown" && <Text style={ui.text}>Пол · {genders[person.gender]}</Text>}
              {!!person.birth_date && <Text style={ui.text}>Дата рождения · {formatDate(person.birth_date)}</Text>}
              {!!person.death_date && <Text style={ui.text}>Дата смерти · {formatDate(person.death_date)}</Text>}
              {!!person.bio && <Text style={ui.text}>{person.bio}</Text>}
            </View>
            <Text accessibilityRole="header" style={ui.title}>Родные</Text>
            {!relatives.length && <Text style={ui.text}>Родство пока не указано.</Text>}
            {relatives.map(({ person: relative, kind, relationId }) => (
              <View key={relationId} style={ui.field}>
                <PersonRow role={kinds[kind]} person={relative} select={select} />
                {manage && editLinks && <ActionButton danger label="Убрать родство" disabled={busy}
                  accessibilityLabel={"Убрать родство с " + relative.display_name} onPress={() => remove(relationId)} />}
              </View>
            ))}
            {manage && (
              <>
                <ActionButton label="Добавить родство" onPress={() => setEditor("link")} />
                <ActionButton secondary label="Изменить карточку" onPress={() => setEditor("edit")} />
                {!!relatives.length && <ActionButton secondary label={editLinks ? "Готово" : "Изменить связи"}
                  onPress={() => setEditLinks(!editLinks)} />}
              </>
            )}
            <ActionButton secondary label="Переместить на схеме"
              onPress={() => { setMoving(person.id); setDiagram(true); select(); }} />
            {manage && <ActionButton danger disabled={busy} label="Удалить карточку" onPress={() => remove()} />}
          </>
        ) : tree && (
          <>
            {!moving && !!tree.persons.length && <View style={ui.choices}>
              <Choice label="Список" selected={!diagram} onPress={() => setDiagram(false)} />
              <Choice label="Схема" selected={diagram} onPress={() => setDiagram(true)} />
            </View>}
            {manage && !moving && <ActionButton label="Добавить человека" onPress={() => setEditor("new")} />}
            {!tree.persons.length ? <Text style={ui.text}>В семейном древе пока нет карточек.</Text>
              : diagram ? (
                <TreeDiagram tree={tree} select={select} moving={moving} busy={busy} onCancel={() => setMoving(undefined)}
                  save={(id, point) => void run(
                    () => client.patch("/tree/persons/" + id, { pos_x: point?.x ?? null, pos_y: point?.y ?? null }),
                    () => setMoving(undefined),
                  )} />
              ) : (
                <>
                  <Search value={query} change={setQuery} />
                  {!matches?.length && <Text style={ui.text}>По этому имени никого не нашли.</Text>}
                  {matches?.map(item => <PersonRow key={item.id} person={item} select={select} />)}
                </>
              )}
          </>
        )}
      </ScrollView>
      {manage && props && (editor === "new" || (editor === "edit" && person)) &&
        <PersonEditor {...props} familyId={familyId} person={editor === "edit" ? person : undefined} />}
      {manage && props && editor === "link" && person && <RelationEditor {...props} person={person} />}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  flex: { flex: 1 },
  horizontal: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
}));
