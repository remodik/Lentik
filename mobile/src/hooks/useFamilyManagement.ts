import { useEffect, useState } from "react";
import { useFamilyEvent } from "./useFamilyEvent";
import client from "../api/client";
import { useFamily } from "../context/FamilyContext";

type Permissions = { base: number; is_administrator: boolean; is_owner: boolean };

// Те же биты, что в app/core/permissions.py. Старший бит проверяет сам API.
const management = {
  channels: 2 ** 10, family: 2 ** 14, gallery: 2 ** 17,
  tree: 2 ** 22, calendar: 2 ** 18, notes: 2 ** 20, reminders: 2 ** 21,
};

export function useFamilyManagement(section: keyof typeof management) {
  const { currentFamily } = useFamily();
  const familyId = currentFamily?.family_id;
  const [revision, setRevision] = useState(0);
  useFamilyEvent(event => {
    if (event.type === "permissions_changed" || event.type === "ownership_transferred") setRevision(n => n + 1);
  });
  const [rights, setRights] = useState<{ familyId: string; data: Permissions }>();

  useEffect(() => {
    if (!familyId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void client.get<Permissions>(`/families/${familyId}/me/permissions`, { signal })
      .then(({ data }) => {
        if (!signal.aborted) setRights({ familyId, data });
      })
      .catch(() => {
        // Сбой проверки прав не должен мешать чтению и работе со своими записями.
        if (!signal.aborted) setRights(undefined);
      });
    return () => controller.abort();
  }, [familyId, revision]);

  if (!rights || rights.familyId !== familyId) return currentFamily?.role === "owner";
  const { base, is_owner, is_administrator } = rights.data;
  return is_owner || is_administrator || (base & management[section]) !== 0;
}
