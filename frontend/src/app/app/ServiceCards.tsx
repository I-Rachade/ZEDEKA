"use client";

import Link from "next/link";
import { useServices, type ModuleCode } from "@/lib/services";
import { useT } from "@/lib/i18n/client";

// Les trois métiers de Zedeka à égalité : repas, colis, course Zed. En haut de l'accueil et de la feuille du bouton
// Services. Repas toujours là ; colis et course suivent la page Services de l'admin (ouvert : carte cliquable,
// « Bientôt » : grisée, caché : absente).
type Card = { key: string; module?: ModuleCode; href: string; emoji: string; image: string; title: string; action: string; tone: string };

const CARDS: Card[] = [
  { key: "meal", href: "/app#repas", emoji: "🍽️", image: "/services/repas.webp", title: "Repas", action: "Commander", tone: "bg-emerald-50 text-emerald-800" },
  { key: "parcel", module: "PARCEL", href: "/colis", emoji: "📦", image: "/services/colis.webp", title: "Colis", action: "Envoyer", tone: "bg-sun-soft text-amber-900" },
  { key: "ride", module: "RIDE", href: "/app/zed", emoji: "🏍️", image: "/services/zed.webp", title: "Course libre", action: "Appeler", tone: "bg-ink-deep text-white" },
];

// Les modules repris par ces cartes : la feuille Services ne les répète pas dans ses autres listes.
export const TRIO_MODULES: ModuleCode[] = ["PARCEL", "RIDE"];

// Les trois cartes côte à côte (photo, nom, bouton). onPick : appelé au choix d'une carte (fermer la feuille) ;
// compact : feuille Services, un peu plus étroite.
export function ServiceTrio({ onPick, compact = false }: { onPick?: () => void; compact?: boolean }) {
  const t = useT();
  const services = useServices();
  const cards = CARDS.map((c) => ({ ...c, state: c.module ? services.modules.find((m) => m.code === c.module)?.state : "ON" })).filter((c) => c.state);
  const cols = cards.length === 3 ? "grid-cols-3" : cards.length === 2 ? "grid-cols-2" : "grid-cols-1";

  return (
    <ul className={`grid ${cols} gap-2.5`}>
      {cards.map((c) => {
        const on = c.state === "ON";
        const body = (
          <>
            <span className="relative block h-[76px] overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element -- petite photo locale, déjà au bon format */}
              <img src={c.image} alt="" width={360} height={366} decoding="async" className={`h-full w-full object-cover ${on ? "" : "grayscale"}`} />
              <span className="absolute left-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-[9px] bg-surface text-[15px] shadow-sm" aria-hidden="true">
                {c.emoji}
              </span>
            </span>
            <span className="flex flex-1 flex-col px-2.5 pb-2.5 pt-1.5">
              <span className={`${compact ? "text-[14px]" : "text-[15px]"} flex-1 whitespace-nowrap font-bold leading-tight`}>{t(c.title)}</span>
              <span className={`mt-1.5 self-start rounded-full px-2.5 py-1 text-[12px] font-bold ${on ? c.tone : "bg-stone-100 text-stone-500"}`}>{on ? t(c.action) : t("Bientôt")}</span>
            </span>
          </>
        );
        const cls = "card-gloss flex h-full flex-col overflow-hidden rounded-[18px]";
        return (
          <li key={c.key}>
            {on ? (
              <Link href={c.href} onClick={onPick} className={`${cls} transition active:scale-[0.97]`}>
                {body}
              </Link>
            ) : (
              <div aria-disabled="true" className={`${cls} opacity-70`}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Boutiques : même style que les trois cartes (photo, pastille, nom, bouton) mais sur toute la largeur, sous elles.
// Affichée seulement quand le module Boutiques est ouvert dans la page Services de l'admin.
export function ShopBanner({ onPick }: { onPick?: () => void }) {
  const t = useT();
  return (
    <Link href="/app/boutiques" onClick={onPick} className="card-gloss flex flex-col overflow-hidden rounded-[18px] transition active:scale-[0.98]">
      <span className="relative block h-[76px] overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element -- petite photo locale, déjà au bon format */}
        <img src="/services/boutiques.webp" alt="" width={840} height={280} decoding="async" className="h-full w-full object-cover" />
        <span className="absolute left-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-[9px] bg-surface text-[15px] shadow-sm" aria-hidden="true">
          🛍️
        </span>
      </span>
      <span className="flex items-center gap-3 px-3 pb-2.5 pt-2">
        <span className="flex-1 text-[15px] font-bold leading-tight">{t("Shopping")}</span>
        <span className="shrink-0 rounded-full bg-sky-50 px-3 py-1 text-[12px] font-bold text-sky-800">{t("Acheter")}</span>
      </span>
    </Link>
  );
}

// Accueil : titre, les trois cartes, la bannière Boutiques et des raccourcis.
export default function ServiceCards() {
  const t = useT();
  const services = useServices();
  const ride = services.modules.some((m) => m.code === "RIDE" && m.state === "ON");
  const shops = services.modules.some((m) => m.code === "SHOP" && m.state === "ON");
  const daily = services.modules.some((m) => m.code === "DAILY" && m.state === "ON");

  return (
    <section className="space-y-3 px-4" aria-labelledby="services-title">
      <h2 id="services-title" className="text-[20px] font-bold leading-tight">
        {t("Que voulez-vous faire ?")}
      </h2>
      <ServiceTrio />
      {shops && <ShopBanner />}
      <div className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-noswipe>
        {daily && <Shortcut href="/app/courses" emoji="🧺" label={t("Courses du quotidien")} />}
        <Shortcut href="/suivi" emoji="📍" label={t("Suivre un colis")} />
        {ride && <Shortcut href="/app/zed" emoji="🕒" label={t("Réserver un Zed")} />}
        <Shortcut href="/app/aide" emoji="💬" label={t("Aide et contact")} />
      </div>
    </section>
  );
}

function Shortcut({ href, emoji, label }: { href: string; emoji: string; label: string }) {
  return (
    <Link href={href} className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-stone-200 px-3.5 text-[14px] font-semibold text-ink transition active:scale-[0.97]">
      <span aria-hidden="true">{emoji}</span>
      {label}
    </Link>
  );
}
