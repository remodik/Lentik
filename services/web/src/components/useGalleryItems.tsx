"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getGallery, type GalleryItem } from "@/lib/api";
import { apiFetch, normalizeApiPayload } from "@/lib/api-base";
import { useConfirm } from "@/components/ConfirmDialog";

const PAGE_SIZE = 50;
const MAX_UPLOAD_SIZE = 50 * 1024 * 1024;

export function useGalleryItems(familyId: string, label: (item: GalleryItem) => string) {
  const { confirm, notify } = useConfirm();
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [operation, setOperation] = useState<"load" | "upload" | "delete" | null>("load");
  const [uploadProgress, setUploadProgress] = useState(0);
  const busy = useRef(false);
  const mounted = useRef(false);
  const path = `/families/${familyId}/gallery`;

  const load = useCallback(async (offset: number, signal?: AbortSignal) => {
    if (busy.current) return;
    busy.current = true;
    setOperation("load");
    setLoadError(false);
    try {
      const page = await getGallery(familyId, PAGE_SIZE, offset, signal);
      if (signal?.aborted) return;
      setMore(page.length === PAGE_SIZE);
      setItems(previous => {
        if (!offset) return page;
        const seen = new Set(previous.map(item => item.id));
        return [...previous, ...page.filter(item => !seen.has(item.id))];
      });
    } catch {
      if (!signal?.aborted) setLoadError(true);
    } finally {
      if (!signal?.aborted) {
        busy.current = false;
        setOperation(null);
      }
    }
  }, [familyId]);

  useEffect(() => {
    const controller = new AbortController();
    mounted.current = true;
    void load(0, controller.signal);
    return () => {
      controller.abort();
      busy.current = false;
      mounted.current = false;
    };
  }, [load]);

  async function uploadFiles(files: FileList | File[]) {
    const batch = Array.from(files);
    if (!batch.length || busy.current || loadError) return;
    busy.current = true;
    setOperation("upload");
    setUploadProgress(0);
    const failed: string[] = [];
    try {
      for (const [index, file] of batch.entries()) {
        if (file.size > MAX_UPLOAD_SIZE) {
          failed.push(`${file.name} — больше 50 МБ`);
        } else {
          const form = new FormData();
          form.append("file", file);
          try {
            const response = await apiFetch(path, { method: "POST", body: form });
            if (response.ok) {
              const created = normalizeApiPayload<GalleryItem>(await response.json());
              setItems(previous => [created, ...previous]);
            } else {
              const reason = response.status === 413 ? "больше 50 МБ"
                : response.status === 415 ? "проверьте формат файла"
                : response.status === 403 ? "нет прав на загрузку"
                : "попробуйте позже";
              failed.push(`${file.name} — ${reason}`);
            }
          } catch {
            failed.push(`${file.name} — проверьте соединение и список загрузок`);
          }
        }
        setUploadProgress(Math.round((index + 1) / batch.length * 100));
      }
      if (failed.length && mounted.current) {
        await notify({
          title: failed.length === batch.length ? "Не удалось загрузить файлы" : "Загружены не все файлы",
          tone: "danger",
          description: <ul className="space-y-1 text-left [overflow-wrap:anywhere]">
            {failed.map((text, i) => <li key={i}>{text}</li>)}
          </ul>,
        });
      }
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }

  async function deleteItems(ids: string[]) {
    const item = items.find(it => it.id === ids[0]);
    if (busy.current || !item) return false;
    busy.current = true;
    try {
      const single = ids.length === 1;
      const accepted = await confirm({
        title: single ? "Удалить файл?" : "Удалить выбранные файлы?",
        description: single ? label(item) : `Выбрано файлов: ${ids.length}. Они будут удалены для всей семьи.`,
        confirmLabel: "Удалить",
        tone: "danger",
      });
      if (!accepted || !mounted.current) return false;
      setOperation("delete");
      const response = single
        ? await apiFetch(`${path}/${item.id}`, { method: "DELETE" })
        : await apiFetch(`${path}/bulk-delete`, { method: "POST", body: JSON.stringify({ ids }) });
      if (!response.ok) throw new Error();

      if (single) {
        setItems(previous => previous.filter(it => it.id !== item.id));
        setSelected(previous => {
          const next = new Set(previous);
          next.delete(item.id);
          return next;
        });
      } else {
        // Сервер может пропустить чужие файлы без перечисления их в ответе.
        // Сверяем все ранее загруженные страницы, а не только первую.
        const remaining = new Map<string, GalleryItem>();
        let hasMore = false;
        for (let offset = 0; offset < items.length; offset += PAGE_SIZE) {
          const page = await getGallery(familyId, PAGE_SIZE, offset);
          if (!mounted.current) return false;
          for (const file of page) remaining.set(file.id, file);
          hasMore = page.length === PAGE_SIZE;
          if (!hasMore) break;
        }
        const skipped = ids.filter(id => remaining.has(id));
        setItems([...remaining.values()]);
        setSelected(new Set(skipped));
        setMore(hasMore);
        setLoadError(false);
        if (skipped.length) {
          await notify({ title: "Некоторые файлы остались", description: "Проверьте права на удаление отмеченных файлов." });
        }
      }
      return true;
    } catch {
      if (mounted.current) await notify({
        title: "Удаление не подтверждено",
        description: "Проверьте соединение и права доступа. Обновите список перед повторной попыткой.",
        tone: "danger",
      });
      return false;
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }

  const footer = (loadError || more || operation) && (
    <div className="flex flex-wrap justify-center items-center gap-3 p-4 text-sm">
      {loadError && <p role="alert">Не удалось загрузить список. Проверьте соединение.</p>}
      {operation ? (
        <p role="status">{operation === "load" ? "Загрузка…" : operation === "delete" ? "Удаляем…" : `Загрузка файлов: ${uploadProgress}%`}</p>
      ) : (
        <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void load(items.length)}>
          {loadError ? "Повторить" : "Загрузить ещё"}
        </button>
      )}
    </div>
  );

  return {
    items, selected, setSelected, more, footer, uploadFiles, deleteItems,
    uploading: operation === "upload", uploadProgress,
    deleting: operation === "delete", busy: !!operation, loadError,
  };
}
