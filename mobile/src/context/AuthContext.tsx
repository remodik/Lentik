import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { isAxiosError } from "axios";
import * as SecureStore from "expo-secure-store";
import { TOKEN_KEY } from "../api/client";
import { getMe } from "../api/me";
import {
  login as apiLogin,
  verifyLogin as apiVerifyLogin,
  register as apiRegister,
  registerByInvite as apiRegisterByInvite,
  logout as apiLogout,
} from "../api/auth";
import { startPushRegistration, stopPushRegistration } from "../push";
import type { Me, TwoFactorChallenge } from "../api/types";

type InviteResult = { username: string; familyId: string };
type PendingInvite = { userId: string; familyId: string; joined: (account: InviteResult) => Promise<void> };

interface AuthContextValue {
  user: Me | null;
  token: string | null;
  loading: boolean;
  restoreFailed: boolean;
  retryRestore: () => Promise<void>;
  login: (username: string, pin: string) => Promise<TwoFactorChallenge | null>;
  verifyLogin: (challengeToken: string, code: string) => Promise<void>;
  register: (username: string, display_name: string, pin: string, birthday: string) => Promise<void>;
  registerByInvite: (token: string, displayName: string, pin: string, birthday: string,
    joined: PendingInvite["joined"]) => Promise<void>;
  logout: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<Me | null>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Сохраняет токен в защищённый стор, если бэкенд его вернул. Если access_token
// пустой (старый/cookie-режим) — не падаем. Раньше тут был баг:
// SecureStore.setItemAsync(KEY, null) кидал исключение и валил вход.
async function persistToken(accessToken: string | null | undefined): Promise<string | null> {
  if (typeof accessToken === "string" && accessToken.length > 0) {
    await SecureStore.setItemAsync(TOKEN_KEY, accessToken);
    return accessToken;
  }
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const restoring = React.useRef(false);
  const pendingInvite = React.useRef<PendingInvite>();

  useEffect(() => {
    void checkAuth();
  }, []);

  const signedInUserId = user?.id;
  useEffect(() => {
    if (signedInUserId) return startPushRegistration(signedInUserId);
  }, [signedInUserId]);

  // И при запуске, и после успешного POST повторяем только проверку профиля.
  // Приглашение к этому моменту уже использовано, одноразовый код тоже.
  const checkAuth = async (issued?: { token: string | null; invite?: PendingInvite }) => {
    if (restoring.current) return;
    restoring.current = true;
    if (issued) pendingInvite.current = issued.invite;
    else setLoading(true);
    try {
      const stored = issued ? issued.token : await SecureStore.getItemAsync(TOKEN_KEY);
      if (stored || issued) {
        const { data } = await getMe();
        const invite = pendingInvite.current;
        pendingInvite.current = undefined;
        if (invite?.userId === data.id) {
          // До выбора семьи не открываем навигацию и не запускаем второй запрос списка.
          setLoading(true);
          await invite.joined({ username: data.username, familyId: invite.familyId });
        }
        setToken(stored);
        setUser(data);
      } else {
        pendingInvite.current = undefined;
      }
      setRestoreFailed(false);
    } catch (error) {
      // /me возвращает 401 для недействительного токена. По контракту enforce_not_banned
      // только 403 с кодом account_banned подтверждает блокировку, остальные 403 можно повторить.
      const response = isAxiosError(error) ? error.response : undefined;
      if (response?.status === 401 || (response?.status === 403 && response.data?.detail?.code === "account_banned")) {
        pendingInvite.current = undefined;
        await stopPushRegistration().catch(() => {});
        await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
        setRestoreFailed(false);
        if (issued) throw error;
      } else if (issued && !issued.token) {
        // Старый API без токена не позволяет восстановить вход из SecureStore.
        pendingInvite.current = undefined;
        throw error;
      } else {
        setRestoreFailed(true);
      }
    } finally {
      restoring.current = false;
      setLoading(false);
    }
  };

  const finishSignIn = async (accessToken: string | null, invite?: PendingInvite) => {
    await checkAuth({ token: await persistToken(accessToken), invite });
  };

  const login = async (username: string, pin: string) => {
    const { data } = await apiLogin(username, pin);
    if (data.requires_2fa) return data;
    await finishSignIn(data.access_token);
    return null;
  };

  const verifyLogin = async (challengeToken: string, code: string) => {
    const { data } = await apiVerifyLogin(challengeToken, code);
    if (!data.access_token) throw new Error("Сервер не вернул токен входа");
    await finishSignIn(data.access_token);
  };

  const register = async (username: string, display_name: string, pin: string, birthday: string) => {
    const { data } = await apiRegister(username, display_name, pin, birthday);
    await finishSignIn(data.access_token);
  };

  const registerByInvite: AuthContextValue["registerByInvite"] = async (invite, displayName, pin, birthday, joined) => {
    const { data } = await apiRegisterByInvite(invite, displayName, pin, birthday);
    await finishSignIn(data.access_token, { userId: data.user_id, familyId: data.family_id, joined });
  };

  const logout = async () => {
    await stopPushRegistration().catch(() => {});
    try {
      await apiLogout();
    } catch {}
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, token, loading, restoreFailed, retryRestore: () => checkAuth(), login, verifyLogin, register, registerByInvite, logout, setUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
};
