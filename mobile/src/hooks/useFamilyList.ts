import { useEffect, useState } from "react";
import { apiErrorMessage } from "../api/errors";

export function useFamilyList<T>(
  familyId: string | undefined,
  load: (familyId: string, signal: AbortSignal) => Promise<T[]>,
  fallback: string,
) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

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
        if (!signal.aborted) setError(apiErrorMessage(err, fallback));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [familyId, load, fallback, revision]);

  return { items, setItems, loading, error, reload: () => setRevision(value => value + 1) };
}
