"use client";

import Link from "next/link";
import { useServices, type ModuleCode } from "@/lib/services";
import { useT } from "@/lib/i18n/client";

// Les métiers de Zedeka à égalité, sur une seule ligne : repas, colis, shopping, course Zed. En haut de l'accueil et
// de la feuille du bouton Services. Repas toujours là ; colis, shopping et course suivent la page Services de l'admin
// (ouvert : carte cliquable, « Bientôt » : grisée, caché : absente).
type Card = { key: string; module?: ModuleCode; href: string; emoji: string; image: string; title: string; short?: string; sub: string; action: string; tone: string };

const CARDS: Card[] = [
  { key: "meal", href: "/app#repas", emoji: "🍽️", image: "/services/repas.webp", title: "Repas", sub: "Restaurants", action: "Commander", tone: "bg-emerald-50 text-emerald-800" },
  { key: "parcel", module: "PARCEL", href: "/colis", emoji: "📦", image: "/services/colis.webp", title: "Colis", sub: "Envoyer", action: "Envoyer", tone: "bg-sun-soft text-amber-900" },
  { key: "shop", module: "SHOP", href: "/app/boutiques", emoji: "🛍️", image: "/services/boutiques.webp", title: "Shopping", sub: "Boutiques", action: "Acheter", tone: "bg-sky-50 text-sky-800" },
  { key: "ride", module: "RIDE", href: "/app/zed", emoji: "🏍️", image: "/services/zed.webp", title: "Course libre", short: "Zed", sub: "Course moto", action: "Appeler", tone: "bg-ink-deep text-white" },
];

// Les modules repris par ces cartes : la feuille Services ne les répète pas dans ses autres listes.
export const TRIO_MODULES: ModuleCode[] = ["PARCEL", "SHOP", "RIDE"];

// Les cartes côte à côte sur une ligne (photo, nom, bouton). onPick : appelé au choix d'une carte (fermer la feuille) ;
// compact : feuille Services, un peu plus étroite. À quatre cartes, textes et boutons plus petits pour tenir.
// tile : accueil (maquette validée le 25/12), tuile carrée avec photo, nom et une ligne grise, sans bouton.
// big : page Services (deux grandes tuiles par ligne).
export function ServiceTrio({ onPick, compact = false, tile = false, big = false }: { onPick?: () => void; compact?: boolean; tile?: boolean; big?: boolean }) {
  const t = useT();
  const services = useServices();
  const cards = CARDS.map((c) => ({ ...c, state: c.module ? services.modules.find((m) => m.code === c.module)?.state : "ON" })).filter((c) => c.state);
  const cols = big ? "grid-cols-2" : ["grid-cols-1", "grid-cols-1", "grid-cols-2", "grid-cols-3", "grid-cols-4"][cards.length];
  const tight = cards.length >= 4 && !big;

  return (
    <ul className={`grid ${cols} ${tight || tile ? "gap-2.5" : "gap-5"}`}>
      {cards.map((c) => {
        const on = c.state === "ON";
        const body = (
          <>
            <span className={`relative block ${tile ? `m-1.5 mb-0 ${big ? "h-[96px]" : "h-[64px]"} rounded-[12px]` : "h-[72px]"} overflow-hidden`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- petite photo locale, déjà au bon format */}
              <img src={c.image} alt="" width={360} height={366} decoding="async" className={`h-full w-full object-cover ${on ? "" : "grayscale"}`} />
              <span className="absolute left-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-[8px] bg-surface text-[13px] shadow-sm" aria-hidden="true">
                {c.emoji}
              </span>
            </span>
            <span className={`flex flex-1 flex-col ${tile && !big ? "items-center px-1.5 text-center" : tile ? "px-2.5" : tight ? "px-1.5" : "px-2"} pb-2 pt-1.5`}>
              <span className={`${tight ? "text-[12.5px]" : compact ? "text-[14px]" : "text-[15px]"} flex-1 truncate font-bold leading-tight`}>{t(tight && c.short ? c.short : c.title)}</span>
              {tile ? (
                <span className="mt-0.5 truncate text-[12px] text-stone-500">{on ? t(c.sub) : t("Bientôt")}</span>
              ) : (
              <span className={`mt-1.5 max-w-full self-start truncate rounded-full ${tight ? "px-1.5 text-[10px] tracking-tight" : "px-2.5 text-[12px]"} py-1 font-bold ${on ? c.tone : "bg-stone-100 text-stone-500"}`}>{on ? t(c.action) : t("Bientôt")}</span>
              )}
            </span>
          </>
        );
        const cls = "card-gloss flex h-full flex-col overflow-hidden rounded-[18px]";
        return (
          <li key={c.key}>
            {on ? (
              <Link href={c.href} onClick={onPick} aria-label={`${t(c.title)} · ${t(c.action)}`} className={`${cls} transition active:scale-[0.97]`}>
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

// Accueil : titre et les cartes des métiers sur une ligne (les raccourcis sous les cartes ont été retirés).
export default function ServiceCards() {
  const t = useT();

  return (
    <section className="px-4" aria-label={t("Que voulez-vous faire ?")}>
      <ServiceTrio tile />
    </section>
  );
}
