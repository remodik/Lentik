import type { ShoppingItem } from "./api";

// Каждая загрузка после события WebSocket заменяет объекты списка. Ответ PUT
// применим только к тому снимку пункта, с которым пользователь начал операцию.
export function applyPurchase(
  items: ShoppingItem[] | undefined,
  original: ShoppingItem,
  updated: ShoppingItem,
) {
  return items?.map(item => item === original ? updated : item);
}
