"use client";

import { useState } from "react";

/** Имя уже есть рядом с аватаром или на самой кнопке. */
export default function AvatarImage({ url, name }: { url?: string | null; name: string }) {
  const [failed, setFailed] = useState<string>();
  if (!url || url === failed) return <>{Array.from(name.trim())[0]?.toUpperCase() ?? "?"}</>;
  return <img src={url} alt="" className="w-full h-full object-cover" onError={() => setFailed(url)} />;
}
