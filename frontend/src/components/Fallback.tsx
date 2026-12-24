"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { T } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";

// Pages « introuvable » et « problème », dans la langue du visiteur et avec une suite possible. Sans elles, Next affiche
// une page blanche en anglais (« This page could not be found. », « Application error »), sans aucun bouton.

type Target = { href: string; label: string };

const SPACES = ["admin", "restaurant", "livreur", "marchand"];
// Premier morceau de l'adresse : « /r/chez-ama » donne « r ».
const sectionOf = (path: string) => path.split("/")[1] ?? "";

// Accueil de l'espace où se trouve la personne : un livreur ne retombe pas sur l'accueil client.
function homeOf(path: string, t: T): Target | null {
  // Borne de commande et tablette d'avis, posées dans un restaurant : le client ne doit pas en sortir.
  const space = sectionOf(path);
  if (space === "borne" || space === "avis") return null;
  return SPACES.includes(space) ? { href: `/${space}`, label: t("Retour à mon espace") } : { href: "/app", label: t("Voir les restaurants") };
}

function missing(path: string, t: T): { title: string; text: string; more?: Target } {
  const section = sectionOf(path);
  if (section === "t" || section === "borne" || section === "avis")
    return { title: t("Ce QR code n'est plus valable"), text: t("Demandez à l'équipe du restaurant : elle prendra votre commande ou vous donnera le bon QR code.") };
  if (section === "commande")
    return {
      title: t("Commande introuvable"),
      text: t("Vérifiez le code reçu (ex. ZD-K7MQ-3XPA), ou cherchez avec votre numéro de téléphone."),
      more: { href: "/suivi", label: t("Suivre une commande") },
    };
  if (section === "r") return { title: t("Ce commerce n'est plus sur Zedeka"), text: t("Le lien est peut-être ancien. D'autres restaurants livrent près de vous.") };
  return { title: t("Cette page n'existe pas"), text: t("Le lien est peut-être ancien ou mal recopié.") };
}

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
