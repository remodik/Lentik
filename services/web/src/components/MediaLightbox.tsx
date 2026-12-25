"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Maximize, Minimize, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import { focusDialog } from "@/lib/focusDialog";
import { useExit } from "@/lib/useExit";
import Tooltip from "@/components/Tooltip";

function sanitizeMediaUrl(url?: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export type LightboxMedia = {
  kind: "image" | "video";
  url: string;
  fileName: string;
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function CustomVideoPlayer({
  src,
  className,
  poster,
  autoPlay,
}: {
  src: string;
  className?: string;
  poster?: string;
  autoPlay?: boolean;
}) {
  const safeSrc = useMemo(() => sanitizeMediaUrl(src), [src]);
  const safePoster = useMemo(() => sanitizeMediaUrl(poster), [poster]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (!v.paused) return v.pause();
    void v.play().catch(e => {
      if (e.name !== "AbortError") setError("Не удалось воспроизвести видео.");
    });
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    if (v.buffered.length > 0) {
      setBuffered(v.buffered.end(v.buffered.length - 1));
    }
  };

  const onSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Number(e.target.value);
    v.currentTime = next;
    setCurrentTime(next);
  };

  const onVolume = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = Number(e.target.value);
    setVolume(next);
    setMuted(next === 0);
    if (videoRef.current) {
      videoRef.current.volume = next;
      videoRef.current.muted = next === 0;
    }
  };

  const toggleFullscreen = () => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const action = document.fullscreenElement
      ? document.exitFullscreen() : wrap.requestFullscreen?.();
    void action?.catch(() => setError("Полноэкранный режим недоступен."));
  };

  const onPointerMove = () => {
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (playing) setShowControls(false);
    }, 2200);
  };

  useEffect(() => {
    const onFullscreen = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPct = duration > 0 ? (buffered / duration) * 100 : 0;

  const control = "w-10 h-10 shrink-0 rounded-[var(--radius-sm)] grid place-items-center hover:bg-[var(--media-overlay)] transition-colors";

  return (
    <div
      ref={wrapRef}
      className={`relative rounded-[var(--radius-md)] overflow-hidden bg-[var(--media-overlay)] text-[color:var(--text-on-photo)] select-none ${className ?? ""}`}
      onPointerMove={onPointerMove}
      onMouseLeave={() => playing && setShowControls(false)}
    >
      <video
        ref={videoRef}
        src={safeSrc ?? undefined}
        poster={safePoster ?? undefined}
        autoPlay={autoPlay}
        onClick={toggle}
        playsInline
        onPlay={() => { setError(""); setPlaying(true); }}
        onError={() => setError("Не удалось загрузить видео. Проверьте соединение и попробуйте ещё раз.")}
        onPause={() => setPlaying(false)}
        onTimeUpdate={onTimeUpdate}
        onLoadedMetadata={() => {
          if (videoRef.current) setDuration(Number.isFinite(videoRef.current.duration) ? videoRef.current.duration : 0);
        }}
        onVolumeChange={() => {
          if (videoRef.current) {
            setVolume(videoRef.current.volume);
            setMuted(videoRef.current.muted);
          }
        }}
        className="block w-full h-full max-h-[inherit] min-h-36 object-contain cursor-pointer"
      />

      {error && <p role="status" className="absolute inset-x-0 top-0 p-2 text-sm bg-[var(--media-overlay)]">{error}</p>}
      {!playing && !error && (
        <span aria-hidden className="absolute inset-x-0 top-0 bottom-16 pointer-events-none grid place-items-center">
          <span className="w-14 h-14 rounded-full bg-[var(--media-overlay)] grid place-items-center shadow-[var(--shadow-md)]">
            <Play className="w-7 h-7 ml-1" strokeWidth={2.4} />
          </span>
        </span>
      )}

      {/* Нижняя панель управления */}
      <div
        className={`absolute inset-x-0 bottom-0 px-2 bg-[var(--media-overlay)] transition-opacity duration-[var(--dur-short)] focus-within:opacity-100 focus-within:pointer-events-auto ${
          showControls || !playing ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Полоса прогресса */}
        <div className="relative h-6 group/seek flex items-center focus-within:outline">
          <div className="absolute inset-x-0 h-1.5 rounded-full bg-[var(--text-on-photo)] opacity-30" />
          <div
            className="absolute h-1.5 left-0 rounded-full bg-[var(--text-on-photo)] opacity-50"
            style={{ width: `${bufferedPct}%` }}
          />
          <div
            className="absolute h-1.5 left-0 rounded-full bg-warm-400"
            style={{ width: `${progressPct}%` }}
          />
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.05}
            value={currentTime}
            onChange={onSeek}
            className="absolute inset-0 w-full opacity-0 cursor-pointer"
            aria-label="Перемотать"
            aria-valuetext={formatTime(currentTime)}
          />
          <span
            className="absolute pointer-events-none w-3.5 h-3.5 rounded-full bg-[var(--text-on-photo)] opacity-0 group-hover/seek:opacity-100 group-focus-within/seek:opacity-100 transition-opacity"
            style={{ left: `calc(${progressPct}% - 7px)` }}
            aria-hidden
          />
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={toggle}
            className={control}
            aria-label={playing ? "Пауза" : "Воспроизвести"}
          >
            {playing ? (
              <Pause className="w-4 h-4" strokeWidth={2.4} />
            ) : (
              <Play className="w-4 h-4 ml-0.5" strokeWidth={2.4} />
            )}
          </button>

          <div className="flex items-center min-w-[4rem] flex-1 max-w-36 mr-1">
            <button
              type="button"
              onClick={() => {
                if (!videoRef.current) return;
                const next = !muted;
                if (!next && !volume) videoRef.current.volume = 1;
                videoRef.current.muted = next;
                setMuted(next);
              }}
              className={control}
              aria-label={muted ? "Включить звук" : "Выключить звук"}
            >
              {muted || volume === 0 ? (
                <VolumeX className="w-4 h-4" strokeWidth={2.2} />
              ) : (
                <Volume2 className="w-4 h-4" strokeWidth={2.2} />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={onVolume}
              className="min-w-0 w-full h-8 accent-warm-400"
              aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
              aria-label="Громкость"
            />
          </div>

          <div className="text-xs font-body tabular-nums text-center leading-tight">
            {formatTime(currentTime)}<wbr /> / {formatTime(duration)}
          </div>

          {typeof document !== "undefined" && document.fullscreenEnabled && (
            <button type="button" onClick={toggleFullscreen} className={control}
              aria-label={fullscreen ? "Свернуть видео" : "На весь экран"}>
              {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MediaLightbox({
  media,
  onClose,
}: {
  media: LightboxMedia | null;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const renderMedia = useExit(media, panel);
  const closing = !media;

  useEffect(() => {
    if (closing) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [closing]);

  if (!renderMedia || typeof document === "undefined") return null;
  const src = sanitizeMediaUrl(renderMedia.url);
  const close = () => {
    panel.current?.querySelector("video")?.pause();
    onClose();
  };
  const button = "w-11 h-11 grid place-items-center rounded-full hover:bg-[var(--media-overlay)] transition-colors";

  return createPortal(
    <div
      ref={closing ? undefined : focusDialog}
      inert={closing}
      className={`lentik-overlay-anim ${closing ? "is-closing" : ""} fixed inset-0 z-[400] flex flex-col p-2 gap-2 bg-[var(--media-overlay)] text-[color:var(--text-on-photo)]`}
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр вложения"
      onKeyDown={e => {
        if (e.key === "Escape" && !document.fullscreenElement) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
      onClick={e => { if (e.target === e.currentTarget || e.target === panel.current) close(); }}
    >
      <div className="flex items-center gap-2 pl-2">
        <p className="truncate mr-auto">{renderMedia.fileName}</p>
        {src && (
          <Tooltip content="Скачать">
            <a href={src} download={renderMedia.fileName} target="_blank" rel="noreferrer" className={button}>
              <Download size={20} aria-hidden />
            </a>
          </Tooltip>
        )}
        <Tooltip content="Закрыть">
          <button type="button" onClick={close} className={button} data-autofocus>
            <X size={20} aria-hidden />
          </button>
        </Tooltip>
      </div>
      <div
        ref={panel}
        className={`lentik-dialog-anim ${closing ? "is-closing" : ""} flex-1 min-h-0 flex items-center justify-center`}
      >
        {renderMedia.kind === "video" && src ? (
          <CustomVideoPlayer
            key={src}
            src={src}
            className="max-w-[1200px] w-full h-full"
            autoPlay
          />
        ) : (
          <PreviewImage key={src} src={src} name={renderMedia.fileName} />
        )}
      </div>
    </div>,
    document.body,
  );
}

function PreviewImage({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <p role="status">Не удалось открыть вложение. Попробуйте ещё раз.</p>;
  return (
    <img
      src={src}
      alt={name}
      onError={() => setFailed(true)}
      className="max-w-full max-h-full object-contain rounded-[var(--radius-md)] shadow-[var(--shadow-deep)]"
    />
  );
}
