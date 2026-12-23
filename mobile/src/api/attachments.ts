import * as Documents from "expo-document-picker";
import * as Photos from "expo-image-picker";
import * as FileSystem from "expo-file-system";
import { API_BASE_URL } from "../config";

export type UploadFile = { uri: string; name: string; type: string; size?: number };

// Заголовок с токеном отправляем только на адрес файлов текущего сервера.
export function attachmentUrl(value: string) {
  const path = value.startsWith(API_BASE_URL + "/") ? value.slice(API_BASE_URL.length) : value;
  return /^\/static\/uploads\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(path)
    ? API_BASE_URL + path
    : null;
}

export async function pickDocuments(): Promise<UploadFile[]> {
  const result = await Documents.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return result.assets.map(file => ({
    name: file.name, type: file.mimeType || "application/octet-stream", uri: file.uri, size: file.size,
  }));
}

export async function pickPhotos(includeVideos = false): Promise<UploadFile[]> {
  const result = await Photos.launchImageLibraryAsync({
    mediaTypes: includeVideos ? Photos.MediaTypeOptions.All : Photos.MediaTypeOptions.Images,
    allowsMultipleSelection: true,
    selectionLimit: 8,
    quality: 1,
  });
  if (result.canceled) return [];
  return result.assets.map((photo, index) => {
    if (photo.type === "video") {
      return {
        uri: photo.uri, type: photo.mimeType || "video/mp4", size: photo.fileSize,
        name: photo.fileName || `video_${index + 1}.${photo.uri.match(/\.(\w+)$/)?.[1] || "mp4"}`,
      };
    }
    // При quality=1 Android копирует исходный HEIC/HEIF без преобразования,
    // но Expo SDK 51 даёт временной копии расширение .jpeg.
    const raw = photo.mimeType?.match(/^image\/(heic|heif)$/i)?.[1]?.toLowerCase();
    const ext = raw || photo.uri.match(/\.(jpe?g|png|heic|heif|webp|gif|bmp)$/i)?.[1]?.toLowerCase();
    const type = ext ? "image/" + (ext === "jpg" ? "jpeg" : ext) : photo.mimeType || "image/jpeg";
    const original = photo.fileName;
    const matches = !ext || original?.toLowerCase().endsWith("." + ext)
      || (type === "image/jpeg" && /\.jpe?g$/i.test(original || ""));
    return {
      uri: photo.uri, type, size: photo.fileSize,
      name: original && matches ? original : `photo_${index + 1}.${ext || "jpg"}`,
    };
  });
}

// Пользовательские фото и документы могут ссылаться на оригинал. Удаляем только записи Expo AV.
export async function disposeUpload(file: Pick<UploadFile, "uri">) {
  const cache = FileSystem.cacheDirectory;
  if (!cache || !file.uri.startsWith(cache)) return;
  if (/^(?:AV|Audio)\/recording-[a-zA-Z0-9_-]+\.m4a$/.test(file.uri.slice(cache.length))) {
    await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => {});
  }
}
