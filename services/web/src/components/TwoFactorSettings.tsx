"use client";

import { useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import { twoFactorApi } from "@/lib/api";

type Props = {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
};

export default function TwoFactorSettings({ enabled, onChange }: Props) {
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string }>();
  const [disabling, setDisabling] = useState(false);
  const [pin, setPin] = useState("");
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function closeForm() {
    setSetup(undefined);
    setDisabling(false);
    setPin("");
    setCode("");
    setError("");
  }

  async function beginSetup() {
    setBusy(true);
    setError("");
    try {
      setSetup(await twoFactorApi.setup());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось начать настройку");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (disabling) {
        await twoFactorApi.disable(pin, code.trim());
        onChange(false);
      } else {
        const { backup_codes } = await twoFactorApi.confirm(pin, code);
        setBackupCodes(backup_codes);
        setCopyStatus("");
        onChange(true);
      }
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройку");
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(backupCodes.join("\n"));
      setCopyStatus("Коды скопированы");
    } catch {
      setCopyStatus("Не удалось скопировать. Выделите коды и скопируйте вручную.");
    }
  }

  return (
    <section className="mt-8 space-y-4 border-t border-[color:var(--border-glass)] pt-6">
      <div>
        <h3 className="font-display text-lg text-[color:var(--text-primary)]">
          Двухфакторная защита
        </h3>
        <p className="text-sm text-[color:var(--text-secondary)]">
          {enabled ? "Включена" : "Выключена"}
        </p>
      </div>

      {backupCodes.length > 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-[color:var(--text-secondary)]">
            Сохраните резервные коды. Каждый можно использовать один раз. После закрытия
            этого блока коды больше не отобразятся.
          </p>
          <ul className="grid gap-1 font-mono text-sm sm:grid-cols-2" aria-label="Резервные коды">
            {backupCodes.map((backupCode) => <li key={backupCode}>{backupCode}</li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-btn ui-btn-primary" onClick={copyCodes}>
              Скопировать коды
            </button>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => setBackupCodes([])}>
              Готово
            </button>
          </div>
          {copyStatus && <p role="status" className="text-sm">{copyStatus}</p>}
        </div>
      ) : setup || disabling ? (
        <form className="space-y-4" onSubmit={save}>
          {setup && (
            <div className="space-y-3">
              <p className="text-sm text-[color:var(--text-secondary)]">
                Отсканируйте QR-код в Google Authenticator или Яндекс Ключе.
              </p>
              <QRCodeSVG value={setup.otpauth_uri} size={192} marginSize={4}
                title="QR-код настройки двухфакторной защиты" className="max-w-full" />
              <p className="text-sm text-[color:var(--text-secondary)]">
                Ключ для ручного ввода
              </p>
              <code className="block break-all text-sm">{setup.secret}</code>
            </div>
          )}
          <label className="block max-w-xs text-sm">
            Текущий PIN
            <input
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
              minLength={4}
              maxLength={8}
              required
              className="glass-input mt-1.5"
            />
          </label>
          <label className="block max-w-xs text-sm">
            {disabling ? "Код из приложения или резервный код" : "Шестизначный код из приложения"}
            <input
              type="text"
              inputMode={disabling ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              value={code}
              onChange={(event) => setCode(disabling ? event.target.value : event.target.value.replace(/\D/g, ""))}
              maxLength={disabling ? 64 : 6}
              required
              className="glass-input mt-1.5"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || pin.length < 4 || (disabling ? !code.trim() : code.length !== 6)}
              className={disabling ? "ui-btn ui-btn-danger" : "ui-btn ui-btn-primary"}
            >
              {disabling ? "Отключить защиту" : "Подтвердить включение"}
            </button>
            <button type="button" className="ui-btn ui-btn-subtle" disabled={busy} onClick={closeForm}>
              Отмена
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="ui-btn ui-btn-subtle"
          disabled={busy}
          onClick={enabled ? () => setDisabling(true) : beginSetup}
        >
          {enabled ? "Отключить" : "Настроить"}
        </button>
      )}

      {error && <p role="alert" className="text-sm text-[color:var(--danger-fg-strong)]">{error}</p>}
    </section>
  );
}
