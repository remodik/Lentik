import type { ShoppingItem } from "./api";

// GET и PUT могут завершиться в любом порядке. Состав списка определяет
// только GET, а значения существующего пункта берём из более новой версии.
export function mergeShoppingList(current: ShoppingItem[] | undefined, incoming: ShoppingItem[]) {
  const known = new Map(current?.map(item => [item.id, item]));
  return incoming.map(item => {
    const existing = known.get(item.id);
    return existing && existing.version > item.version ? existing : item;
  });
}

export function applyPurchase(items: ShoppingItem[] | undefined, updated: ShoppingItem) {
  return items?.map(item =>
    item.id === updated.id && item.version < updated.version ? updated : item
  );
}
