"use client";

import { useEffect, useRef, useState } from "react";
import Modal from "@/components/Modal";
import { sendVoiceMessage, type Message } from "@/lib/api";

type Props = {
  familyId: string;
  chatId: string;
  chatName: string;
  onDelivered: (message: Message) => void;
  onClose: () => void;
};

export default function ChatVoiceRecorder({ familyId, chatId, chatName, onDelivered, onClose }: Props) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let url: string | undefined;

    function release() {
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    }

    async function start() {
      if (cancelled) return;
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setError("В этом браузере запись недоступна. Откройте сайт через HTTPS в браузере с поддержкой записи.");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          release();
          return;
        }
        const mimeType = ["audio/webm", "audio/ogg", "audio/mp4"].find((type) =>
          MediaRecorder.isTypeSupported(type),
        );
        const input = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        const chunks: Blob[] = [];
        input.ondataavailable = ({ data }) => {
          if (data.size) chunks.push(data);
        };
        input.onerror = () => {
          if (cancelled) return;
          release();
          input.onstop = null;
          setRecording(false);
          setError("Запись прервалась. Проверьте микрофон и попробуйте ещё раз.");
        };
        input.onstop = () => {
          release();
          if (cancelled) return;
          setRecording(false);
          const blob = new Blob(chunks, { type: input.mimeType || chunks[0]?.type });
          if (!blob.size || blob.size > 10 * 1024 * 1024) {
            setError(blob.size ? "Запись превышает 10 МБ. Запишите более короткое сообщение." : "Не удалось записать звук.");
            return;
          }
          url = URL.createObjectURL(blob);
          setPreview({ blob, url });
        };
        input.start();
        recorder.current = input;
        setRecording(true);
        timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
      } catch {
        release();
        if (!cancelled) setError("Не удалось включить микрофон. Проверьте разрешение на запись звука.");
      }
    }

    // Не запрашиваем доступ повторно при проверочном размонтировании React.
    queueMicrotask(start);
    return () => {
      cancelled = true;
      const input = recorder.current;
      if (input?.state === "recording") input.stop();
      release();
      if (url) URL.revokeObjectURL(url);
    };
  }, []);

  function stop() {
    // Кнопка остановки исчезнет при появлении плеера.
    cancelButton.current?.focus();
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  async function send() {
    if (!preview || sending) return;
    setSending(true);
    setError("");
    try {
      const message = await sendVoiceMessage(familyId, chatId, preview.blob);
      onDelivered(message);
      onClose();
    } catch {
      setSending(false);
      setError("Не удалось отправить запись. Проверьте соединение и повторите попытку.");
    }
  }

  return (
    <Modal title="Голосовое сообщение" size="sm" onClose={() => !sending && onClose()}
      closeOnBackdrop={false}
      footer={
        <>
          <button ref={cancelButton} type="button" className="ui-btn ui-btn-subtle" disabled={sending} onClick={onClose}>
            Отмена
          </button>
          {recording && (
            <button type="button" className="ui-btn ui-btn-primary" onClick={stop}>Остановить</button>
          )}
          {preview && (
            <button type="button" className="ui-btn ui-btn-primary" disabled={sending} onClick={send}>
              {sending ? "Отправляем…" : "Отправить"}
            </button>
          )}
        </>
      }
    >
      <p className="mb-2 break-words">Чат «{chatName}»</p>
      {error && <p role="alert" className="text-[color:var(--danger-fg-bold)]">{error}</p>}
      {recording && <p role="timer">Идёт запись · {seconds} с</p>}
      {!recording && !preview && !error && <p role="status">Разрешите доступ к микрофону в браузере.</p>}
      {preview && (
        <>
          <p role="status">Перед отправкой можно прослушать запись.</p>
          <audio aria-label="Прослушать запись" className="mt-2 w-full" controls src={preview.url} />
        </>
      )}
    </Modal>
  );
}
