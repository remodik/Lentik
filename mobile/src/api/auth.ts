import { registrationBody } from "./authFields";
import client from "./client";
import type { AuthResponse, PinLoginResponse } from "./types";

// POST /auth/pin — вход по логину и PIN-коду
export const login = (username: string, pin: string) =>
  client.post<PinLoginResponse>("/auth/pin", { username, pin });

// POST /auth/2fa/verify — завершение входа по коду из приложения или резервному коду
export const verifyLogin = (challenge_token: string, code: string) =>
  client.post<AuthResponse>("/auth/2fa/verify", { challenge_token, code });

// POST /auth/register — регистрация
export const register = (username: string, display_name: string, pin: string, birthday: string) =>
  client.post<AuthResponse>("/auth/register", registrationBody(username, display_name, pin, birthday));

// При вступлении нового участника логин назначает сервер.
export const registerByInvite = (token: string, display_name: string, pin: string, birthday: string) =>
  client.post<AuthResponse & { family_id: string }>("/auth/invite", { token, display_name, pin, birthday });

// POST /auth/logout
export const logout = () => client.post("/auth/logout");

// POST /auth/ws-ticket — одноразовый короткоживущий тикет для WebSocket-handshake.
// Бэкенд для WS принимает cookie или ?ticket=, но НЕ ?token=, поэтому нативный
// клиент сначала берёт тикет (по Bearer), затем подключает WS с ?ticket=.
export async function getWsTicket(): Promise<string | null> {
  try {
    const { data } = await client.post<{ ticket: string; expires_in: number }>(
      "/auth/ws-ticket",
    );
    return data.ticket ?? null;
  } catch {
    return null;
  }
}
