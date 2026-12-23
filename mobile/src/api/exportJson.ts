import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";

export function shareJson(name: string, value: unknown, signal?: AbortSignal) {
  return shareFile(name, "json", JSON.stringify(value, null, 2), signal);
}

export function shareText(name: string, text: string, signal?: AbortSignal) {
  return shareFile(name, "txt", text, signal);
}

async function shareFile(name: string, type: "json" | "txt", text: string, signal?: AbortSignal) {
  if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) {
    throw new Error("На устройстве недоступен обмен файлами");
  }
  if (signal?.aborted) return;
  const label = name.replace(/[^a-zа-яё0-9_-]+/gi, "-").slice(0, 60).replace(/^-+|-+$/g, "") || "chat";
  const file = FileSystem.cacheDirectory + "lentik-" + label + "-" + Date.now() + "." + type;
  const clean = () => { void FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {}); };
  try {
    await FileSystem.writeAsStringAsync(file, text);
    if (signal?.aborted) return clean();
    await Sharing.shareAsync(file, {
      mimeType: type === "json" ? "application/json" : "text/plain",
      UTI: type === "json" ? "public.json" : "public.utf8-plain-text",
      dialogTitle: "Сохранить копию",
    });
    // Android возвращает управление ещё до того, как другое приложение прочтёт файл.
    setTimeout(clean, 300000);
  } catch (error) {
    clean();
    throw error;
  }
}
