export type Gender = "male" | "female" | "other" | "unknown";
export type TreePerson = {
  id: string;
  user_id: string | null;
  display_name: string;
  avatar_url: string | null;
  birth_date: string | null;
  death_date: string | null;
  gender: Gender;
  bio: string | null;
  pos_x: number | null;
  pos_y: number | null;
};
export type TreeRelation = {
  id: string;
  person_a_id: string;
  person_b_id: string;
  relation_type: "parent" | "spouse";
};
export type Tree = { persons: TreePerson[]; relations: TreeRelation[] };
export type Relative = "parent" | "child" | "spouse";

export function relationBody(person: string, relative: string, kind: Relative): Omit<TreeRelation, "id"> {
  return {
    person_a_id: kind === "parent" ? relative : person,
    person_b_id: kind === "parent" ? person : relative,
    relation_type: kind === "spouse" ? "spouse" : "parent",
  };
}

export function relativesOf(tree: Tree, id: string) {
  const people = new Map(tree.persons.map(person => [person.id, person]));
  const relatives: { person: TreePerson; kind: Relative; relationId: string }[] = [];
  for (const link of tree.relations) {
    const first = link.person_a_id === id;
    if (!first && link.person_b_id !== id) continue;
    const person = people.get(first ? link.person_b_id : link.person_a_id);
    if (person) relatives.push({
      person, relationId: link.id, kind: link.relation_type === "spouse" ? "spouse" : first ? "child" : "parent",
    });
  }
  return relatives;
}

// Даты в древе — календарные. Преобразование через UTC сдвинуло бы день рождения.
export function formatDate(date: string | null) {
  return date ? date.split("-").reverse().join(".") : "";
}

export function parseDate(value: string) {
  if (!value.trim()) return null;
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value.trim());
  if (!match) return undefined;
  const [, day, month, year] = match;
  const iso = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  const parsed = new Date(iso + "T00:00:00Z");
  return +year && Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : undefined;
}

// Размеры и отступы схемы совпадают с FamilyTreeView на сайте. Координаты хранятся на сервере.
export const cardWidth = 220;
export const cardHeight = 76;
export function treePositions(tree: Tree) {
  const levels = new Map<string, number>();
  const parents = tree.relations.filter(link => link.relation_type === "parent");
  for (let depth = 0; depth < tree.persons.length; depth++) {
    let changed = false;
    for (const { person_a_id: parent, person_b_id: child } of parents) {
      const next = (levels.get(parent) ?? 0) + 1;
      if (next > (levels.get(child) ?? 0)) { levels.set(child, next); changed = true; }
    }
    if (!changed) break;
  }
  const rows = new Map<number, TreePerson[]>();
  for (const person of tree.persons) {
    const level = levels.get(person.id) ?? 0;
    if (!rows.has(level)) rows.set(level, []);
    rows.get(level)!.push(person);
  }
  const widest = Math.max(...Array.from(rows.values(), row => row.length));
  const positions = new Map<string, { x: number; y: number }>();
  for (const [level, row] of rows) {
    row.forEach((person, index) => {
      positions.set(person.id, {
        x: person.pos_x ?? 32 + ((widest - row.length) / 2 + index) * (cardWidth + 36),
        y: person.pos_y ?? 32 + level * (cardHeight + 88),
      });
    });
  }
  return positions;
}
