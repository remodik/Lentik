import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import client from "../api/client";
import { apiErrorMessage } from "../api/errors";

export function useFamilyResource<T>(
  path: string,
  merge?: (previous: T | undefined, incoming: T) => T,
) {
  const [resource, setResource] = useState<{ path: string; data?: T; error?: string; loading: boolean }>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setResource(previous => ({ path, data: previous?.path === path ? previous.data : undefined, loading: true }));
    void client.get<T>(path, { signal }).then(({ data }) => {
      if (signal.aborted) return;
      setResource(previous => ({
        path, data: merge ? merge(previous?.data, data) : data, loading: false,
      }));
    }).catch(err => {
      if (signal.aborted) return;
      const error = apiErrorMessage(err, "Не удалось загрузить данные. Проверьте подключение к интернету.");
      const clear = [401, 403, 404].includes(err.response?.status);
      setResource(previous => ({ path, data: clear ? undefined : previous?.data, error, loading: false }));
    });
    return () => controller.abort();
  }, [path, revision, merge]);

  const update = useCallback((apply: (data: T) => T) => {
    setResource(previous => previous?.path === path && previous.data !== undefined
      ? { ...previous, data: apply(previous.data) } : previous);
  }, [path]);

  const result = resource?.path === path ? resource : undefined;
  return { data: result?.data, error: result?.error, loading: result?.loading ?? true, reload, update };
}

export function useFamilyAction(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function run(action: () => Promise<unknown>, onSuccess?: () => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
      onSuccess?.();
    } catch (error) {
      Alert.alert("Не удалось сохранить", apiErrorMessage(error, "Проверьте интернет и повторите попытку."));
    } finally {
      pending.current = false;
      setBusy(false);
      reload();
    }
  }

  return { busy, run };
}
