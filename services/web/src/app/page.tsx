import Link from "next/link";
import { CalendarDays, House, Images, MessageCircle, ShieldCheck, TreePine, Wallet } from "lucide-react";
import EnterAppButton from "@/components/EnterAppButton";

const features = [
  [MessageCircle, "Чаты и звонки", "Обменивайтесь сообщениями и созванивайтесь всей семьёй."],
  [Images, "Общий альбом", "Собирайте фотографии, видео и документы в одном месте."],
  [CalendarDays, "Семейный календарь", "Планируйте встречи и ставьте напоминания о важных датах."],
  [Wallet, "Бюджет", "Записывайте общие расходы и смотрите, кто сколько внёс."],
  [TreePine, "Семейное древо", "Добавляйте родных и отмечайте родственные связи."],
  [ShieldCheck, "Доступ по приглашению", "Выбирайте, кого пригласить и какие права дать участникам."],
] as const;

export default function Home() {
  return (
    <main className="welcome mx-auto px-5 sm:px-8">
      <header className="flex items-center justify-between gap-3 py-6">
        <span className="brand"><House aria-hidden />Lentik</span>
        <EnterAppButton className="ui-btn ui-btn-subtle" />
      </header>

      <section className="welcome-story">
        <div className="min-w-0">
          <h1 className="font-display">Свои люди<br />в одном месте</h1>
          <p className="mt-5 text-lg text-ink-600">
            Семейный мессенджер для разговоров, общих планов и фотографий, к которым хочется возвращаться.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/register" className="ui-btn ui-btn-primary" data-testid="register-link">
              Создать аккаунт
            </Link>
            <Link href="/onboarding?step=join" className="ui-btn" data-testid="join-by-invite-btn">
              Войти по приглашению
            </Link>
          </div>
        </div>
        <picture>
          <source media="(max-width: 600px)" srcSet="/lake-600.webp" />
          <img src="/lake-600.webp" srcSet="/lake-600.webp 600w, /lake-1200.webp 1200w"
            sizes="(min-width: 1200px) 600px, (min-width: 900px) 49vw, 100vw"
            width={600} height={400} fetchPriority="high" alt="" />
        </picture>
      </section>

      <section aria-label="Возможности Lentik" className="welcome-features grid sm:grid-cols-2 lg:grid-cols-3 gap-8">
        {features.map(([Icon, title, text]) => (
          <div key={title} className="flex gap-3">
            <Icon className="shrink-0 mt-1 text-[color:var(--text-muted)]" size={20} aria-hidden />
            <div>
              <h2 className="font-display text-xl">{title}</h2>
              <p className="mt-1 text-ink-500">{text}</p>
            </div>
          </div>
        ))}
      </section>
      <footer className="flex flex-wrap items-center justify-between gap-4 py-6 text-ink-500">
        <p>В одном аккаунте можно общаться с несколькими семьями.</p>
        <EnterAppButton className="ui-btn ui-btn-subtle">Открыть Lentik</EnterAppButton>
      </footer>
    </main>
  );
}
