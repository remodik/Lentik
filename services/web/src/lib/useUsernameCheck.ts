import { useEffect, useState } from "react";
import { apiFetch } from "./api-base";

export function useUsernameCheck(username: string, original?: string) {
  const [check, setCheck] = useState<{
    username: string;
    status: "checking" | "taken" | "available" | "failed";
    suggestions?: string[];
  }>();
  const login = username.trim();
  const shouldCheck = login.length >= 2 && login !== original?.trim();
  const status = !shouldCheck ? undefined : check?.username === login ? check.status : "checking";

  useEffect(() => {
    if (!shouldCheck) {
      setCheck(undefined);
      return;
    }
    const controller = new AbortController();
    setCheck({ username: login, status: "checking" });
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/auth/check-username?username=${encodeURIComponent(login)}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (typeof data.available !== "boolean") throw new Error();
        if (!controller.signal.aborted) {
          setCheck({
            username: login,
            status: data.available ? "available" : "taken",
            suggestions: data.suggestions,
          });
        }
      } catch {
        if (!controller.signal.aborted) setCheck({ username: login, status: "failed" });
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [login, shouldCheck]);

  return { status, suggestions: status === "taken" ? check?.suggestions ?? [] : [] };
}
