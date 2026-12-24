"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useT } from "@/lib/i18n/client";
import { homeOf, missing } from "./fallbackRoutes";

// Pages « introuvable » et « problème », dans la langue du visiteur et avec une suite possible. Sans elles, Next affiche
// une page blanche en anglais (« This page could not be found. », « Application error »), sans aucun bouton.

const MAIN = "inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-emerald-600 px-4 py-3 font-semibold text-white";
const SECOND = "inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-stone-300 bg-surface px-4 py-3 font-semibold text-stone-900";

function Frame({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-sm flex-col justify-center px-4 py-10 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-2 text-stone-600">{text}</p>
      <div className="mt-6 space-y-3">{children}</div>
    </div>
  );
}

export function NotFoundView() {
  const t = useT();
  const path = usePathname() ?? "/";
  const { title, text, more } = missing(path, t);
  const home = homeOf(path, t);
  return (
    <Frame title={title} text={text}>
      {more && (
        <Link href={more.href} className={MAIN}>
          {more.label}
        </Link>
      )}
      {home && (
        <Link href={home.href} className={more ? SECOND : MAIN}>
          {home.label}
        </Link>
      )}
    </Frame>
  );
}

export function CrashView() {
  const t = useT();
  const home = homeOf(usePathname() ?? "/", t);
  return (
    <Frame title={t("La page n'a pas pu s'afficher")} text={t("Le problème vient de nous ou du réseau, pas de vous. Réessayez dans un instant.")}>
      {/* Rechargement complet : après une mise en ligne, les anciens fichiers de la page n'existent plus. */}
      <button type="button" onClick={() => window.location.reload()} className={MAIN}>
        {t("Réessayer")}
      </button>
      {/* Lien simple, pas de navigation interne : on repart d'une page neuve. */}
      {home && (
        <a href={home.href} className={SECOND}>
          {home.label}
        </a>
      )}
    </Frame>
  );
}
