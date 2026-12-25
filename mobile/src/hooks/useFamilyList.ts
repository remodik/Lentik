import { useCallback, useEffect, useState } from "react";
import { apiErrorMessage } from "../api/errors";

export function useFamilyList<T>(
  familyId: string | undefined,
  load: (familyId: string, signal: AbortSignal) => Promise<T[]>,
  fallback: string,
) {
  const [items, setItems] = useState<T[]>([]);
  const [owner, setOwner] = useState(familyId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (owner === familyId) return;
    setOwner(familyId);
    setItems([]);
    setError("");
  }, [familyId, owner]);

  useEffect(() => {
    if (!familyId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    void load(familyId, signal)
      .then(data => {
        if (!signal.aborted) setItems(data);
      })
      .catch(err => {
        if (signal.aborted) return;
        if ([401, 403, 404].includes(err?.response?.status)) setItems([]);
        setError(apiErrorMessage(err, fallback));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [familyId, load, fallback, revision]);

  return {
    items: owner === familyId ? items : [], setItems,
    loading: owner !== familyId || loading, error: owner === familyId ? error : "",
    reload,
  };
}
