import Link from "next/link";
import { House } from "lucide-react";

export default function NotFound() {
  return (
    <main className="auth-page text-center">
      <div>
        <Link href="/" className="brand"><House aria-hidden />Lentik</Link>
        <h1 className="font-display text-3xl">Страница не найдена</h1>
        <p className="my-5 text-ink-600">Проверьте ссылку или вернитесь к своим чатам.</p>
        <Link href="/app" className="ui-btn ui-btn-primary">Открыть Lentik</Link>
      </div>
    </main>
  );
}
