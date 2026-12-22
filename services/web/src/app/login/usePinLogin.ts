import { useState } from "react";
import { loginByPin, twoFactorApi, type ApiError } from "@/lib/api";

// Обычный вход и вход по приглашению должны дождаться одной и той же сессии.
export function usePinLogin() {
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");

  function reset() {
    setChallenge("");
    setCode("");
  }

  async function authenticate(username: string, pin: string): Promise<boolean> {
    if (!challenge) {
      const result = await loginByPin(username.trim(), pin);
      if (result.requires_2fa) {
        setChallenge(result.challenge_token);
        return false;
      }
      return true;
    }

    try {
      await twoFactorApi.verify(challenge, code.trim());
      setChallenge("");
      return true;
    } catch (error) {
      if ((error as ApiError)?.status === 410) setChallenge("");
      throw error;
    } finally {
      setCode("");
    }
  }

  return { challenge, code, setCode, reset, authenticate };
}
