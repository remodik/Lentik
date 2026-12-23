import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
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

interface AuthContextValue {
  user: Me | null;
  token: string | null;
  loading: boolean;
  login: (username: string, pin: string) => Promise<TwoFactorChallenge | null>;
  verifyLogin: (challengeToken: string, code: string) => Promise<void>;
  register: (username: string, display_name: string, pin: string, birthday: string) => Promise<void>;
  registerByInvite: (token: string, displayName: string, pin: string, birthday: string) =>
    Promise<{ username: string; familyId: string }>;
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

  useEffect(() => {
    void checkAuth();
  }, []);

  const signedInUserId = user?.id;
  useEffect(() => {
    if (signedInUserId) return startPushRegistration(signedInUserId);
  }, [signedInUserId]);

  const checkAuth = async () => {
    try {
      const stored = await SecureStore.getItemAsync(TOKEN_KEY);
      if (stored) {
        setToken(stored);
        const { data } = await getMe();
        setUser(data);
      }
    } catch {
      await stopPushRegistration().catch(() => {});
      await SecureStore.deleteItemAsync(TOKEN_KEY);
    } finally {
      setLoading(false);
    }
  };

  const finishSignIn = async (accessToken: string | null) => {
    const storedToken = await persistToken(accessToken);
    const me = await getMe();
    setToken(storedToken);
    setUser(me.data);
    return me.data;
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

  const registerByInvite = async (invite: string, displayName: string, pin: string, birthday: string) => {
    const { data } = await apiRegisterByInvite(invite, displayName, pin, birthday);
    const me = await finishSignIn(data.access_token);
    return { username: me.username, familyId: data.family_id };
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
      value={{ user, token, loading, login, verifyLogin, register, registerByInvite, logout, setUser }}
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
