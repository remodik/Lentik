import { useState, useCallback, useRef } from "react";
import { useFocusEffect } from "@react-navigation/native";
import client from "../api/client";
import { getFamily } from "../api/families";
import type { FamilyDetail } from "../api/types";
import type { FamilyRights } from "../api/familySettings";
import { useFamilyEvent } from "./useFamilyEvent";

export function useFamilyDetails(id?: string) {
  const request = useRef(0);
  const [detail, setDetail] = useState<FamilyDetail>();
  const [rights, setRights] = useState<FamilyRights>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    if (!id) return;
    const generation = ++request.current;
    setLoading(true);
    const [family, access] = await Promise.allSettled([
      getFamily(id),
      client.get<FamilyRights>("/families/" + id + "/me/permissions"),
    ]);
    if (generation !== request.current) return;
    setDetail(family.status === "fulfilled" ? family.value.data : undefined);
    setRights(access.status === "fulfilled" ? access.value.data : undefined);
    setFailed(family.status === "rejected");
    setLoading(false);
  }, [id]);

  useFocusEffect(useCallback(() => {
    void reload();
    return () => { request.current++; };
  }, [reload]));

  useFamilyEvent(event => {
    if (event.type === "presence_update") {
      setDetail(previous => previous && ({
        ...previous,
        members: previous.members.map(m => m.user_id !== event.user_id ? m :
          { ...m, is_online: event.is_online, last_seen_at: event.last_seen_at }),
      }));
    } else if (["member_kicked", "ownership_transferred", "permissions_changed", "member_joined"].includes(event.type)) {
      void reload();
    }
  });

  return { detail, rights, loading, failed, reload };
}
