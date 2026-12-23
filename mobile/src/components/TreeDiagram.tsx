import React, { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { cardHeight, cardWidth, treePositions, type Tree } from "../api/tree";
import { themedStyles, colors, fontSize, radius, spacing } from "../theme";
import { ActionButton, IconButton, familyScreenStyles as ui } from "./FamilyScreenControls";
import UserAvatar from "./UserAvatar";

type Point = { x: number; y: number };

// Тонкие линии не требуют растрового холста размером со всё древо.
function Link({ from, to, spouse }: { from: Point; to: Point; spouse: boolean }) {
  const x = from.x + cardWidth / 2;
  const y = from.y + cardHeight / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (spouse) {
    const width = Math.hypot(dx, dy);
    return <View style={[styles.spouseLine, {
      width, top: y + dy / 2, left: x + (dx - width) / 2, transform: [{ rotate: Math.atan2(dy, dx) + "rad" }],
    }]} />;
  }
  const middle = y + dy / 2;
  return (
    <>
      <View style={[styles.line, { left: x, width: 2, top: Math.min(y, middle), height: Math.abs(dy) / 2 }]} />
      <View style={[styles.line, { left: Math.min(x, x + dx), width: Math.abs(dx), top: middle, height: 2 }]} />
      <View style={[styles.line, { left: x + dx, width: 2, top: Math.min(middle, y + dy), height: Math.abs(dy) / 2 }]} />
    </>
  );
}

export default function TreeDiagram({ tree, select, moving, busy, onCancel, save }: {
  tree: Tree;
  select: (id: string) => void;
  moving?: string;
  busy: boolean;
  onCancel: () => void;
  save: (id: string, position: Point | null) => void;
}) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const scroll = useRef<ScrollView>(null);
  const positions = treePositions(tree);
  const start = moving ? positions.get(moving) : undefined;
  if (moving && start) positions.set(moving, { x: start.x + offset.x, y: start.y + offset.y });
  const here = moving && positions.get(moving);
  const width = Math.max(...Array.from(positions.values(), p => p.x)) + cardWidth + 32;
  const height = Math.max(...Array.from(positions.values(), p => p.y)) + cardHeight + 32;
  const active = tree.persons.find(person => person.id === moving);
  const focusX = here ? here.x : undefined;
  const viewport = here ? Math.min(height, cardHeight * 3) : height;
  const top = here ? -Math.max(0, Math.min(height - viewport, here.y - cardHeight)) : 0;
  useEffect(() => {
    if (focusX != null) scroll.current?.scrollTo({ x: Math.max(0, focusX - 32), animated: false });
  }, [focusX]);

  return (
    <View style={ui.field}>
      {here && active ? (
        <View style={ui.row}>
          <Text style={ui.title}>Положение карточки · {active.display_name}</Text>
          <Text style={ui.text}>Изменения увидит вся семья.</Text>
          <View style={styles.arrows}>
            <IconButton icon="arrow-back" label="Влево" disabled={busy || here.x <= 0}
              onPress={() => setOffset({ ...offset, x: offset.x - Math.min(32, here.x) })} />
            <IconButton icon="arrow-up" label="Вверх" disabled={busy || here.y <= 0}
              onPress={() => setOffset({ ...offset, y: offset.y - Math.min(32, here.y) })} />
            <IconButton icon="arrow-down" label="Вниз" disabled={busy}
              onPress={() => setOffset({ ...offset, y: offset.y + 32 })} />
            <IconButton icon="arrow-forward" label="Вправо" disabled={busy}
              onPress={() => setOffset({ ...offset, x: offset.x + 32 })} />
          </View>
          <ActionButton label="Сохранить положение" disabled={busy} onPress={() => save(active.id, here)} />
          <ActionButton secondary label="Вернуть на исходное место" disabled={busy}
            onPress={() => save(active.id, null)} />
          <ActionButton secondary label="Отмена" disabled={busy} onPress={onCancel} />
        </View>
      ) : <Text style={ui.text}>Листайте схему в стороны. Нажмите на имя, чтобы открыть карточку.</Text>}
      <ScrollView horizontal ref={scroll} persistentScrollbar style={{ height: viewport }}>
        <View style={{ width, height, top }}>
          {tree.relations.map(link => {
            const from = positions.get(link.person_a_id);
            const to = positions.get(link.person_b_id);
            return from && to && <Link key={link.id} from={from} to={to} spouse={link.relation_type === "spouse"} />;
          })}
          {tree.persons.map(person => {
            const point = positions.get(person.id)!;
            return (
              <TouchableOpacity key={person.id} accessibilityRole="button" accessibilityLabel={person.display_name}
                style={[styles.card, { left: point.x, top: point.y }, moving === person.id && styles.selected]}
                disabled={!!moving} onPress={() => select(person.id)}>
                <UserAvatar name={person.display_name} url={person.avatar_url} />
                <Text numberOfLines={2} style={styles.name}>{person.display_name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
      <Text style={ui.text}>Сплошная линия соединяет родителя и ребёнка. Пунктиром отмечены супруги.</Text>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  line: { position: "absolute", backgroundColor: colors.primary },
  spouseLine: { position: "absolute", borderWidth: 1, borderStyle: "dashed", borderColor: colors.success },
  arrows: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap" },
  card: { position: "absolute", width: cardWidth, height: cardHeight, borderRadius: radius.md, borderWidth: 1,
    borderColor: colors.primary, backgroundColor: colors.surface, padding: spacing.sm,
    flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { color: colors.text, fontSize: fontSize.sm, flex: 1, fontWeight: "600" },
  selected: { borderWidth: 3, zIndex: 1, backgroundColor: colors.surfaceWarm },
}));
