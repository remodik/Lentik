import { useState } from "react";
import { loginByPin, twoFactorApi, type ApiError } from "@/lib/api";
import { isValidPin, PIN_ERROR } from "@/lib/pin";

type Challenge = { token: string; username: string };

// Обычный вход и вход по приглашению должны дождаться одной и той же сессии.
export function usePinLogin() {
  const [challenge, setChallenge] = useState<Challenge>();
  const [code, setCode] = useState("");

  function reset() {
    setChallenge(undefined);
    setCode("");
  }

  function validationError(username: string, pin: string) {
    if (challenge) {
      if (!code.trim()) return { message: "Введите код подтверждения", field: "second-factor-code" };
    } else {
      if (!username.trim()) return { message: "Введите логин", field: "username" };
      if (!isValidPin(pin)) return { message: PIN_ERROR, field: "pin" };
    }
  }

  async function authenticate(username: string, pin: string): Promise<string | null> {
    if (!challenge) {
      const login = username.trim();
      const result = await loginByPin(login, pin);
      if (result.requires_2fa) {
        setChallenge({ token: result.challenge_token, username: login });
        return null;
      }
      return login;
    }

    try {
      await twoFactorApi.verify(challenge.token, code.trim());
      setChallenge(undefined);
      return challenge.username;
    } catch (error) {
      if ((error as ApiError)?.status === 410) setChallenge(undefined);
      throw error;
    } finally {
      setCode("");
    }
  }

  return { challenge, code, setCode, reset, validationError, authenticate };
}
