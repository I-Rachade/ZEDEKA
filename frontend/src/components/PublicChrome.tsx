"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo, { LogoMark } from "@/components/Logo";
import AppShell from "@/app/app/AppShell";
import { LanguageSwitch, useT } from "@/lib/i18n/client";
import { LEGAL_LINKS } from "@/lib/legal";
import TableLock from "@/components/TableLock";

// Client à table (QR code) : ramené sur sa table jusqu'à l'addition réglée (1 h au plus), quel que soit le cadre de la page ouverte.
export default function PublicChrome({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TableLock />
      <Chrome>{children}</Chrome>
    </>
  );
}

// En-tête du site public ; l'application client, l'application livreur, l'appli marchand, l'admin et l'espace restaurant ont leur propre cadre.
function Chrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const t = useT();
  // Connexions comprises : elles ont leur propre bandeau vert (refonte du 02/01), sans l'en-tête du site au-dessus.
  const panel = /^\/(admin|restaurant)(\/|$)/.test(pathname);
  // L'écran du bureau (moniteur du Raspberry Pi) occupe tout l'écran, sans en-tête.
  // La page de présentation /decouvrir a son propre en-tête et ses bandes pleine largeur.
  if (panel || /^\/(app|livreur|equipe|marchand|ecran|ecran-technique|decouvrir)(\/|$)/.test(pathname)) return <>{children}</>;
  // Colis et suivi vivent dans le cadre de l'application client (barre du haut et onglets), comme l'accueil.
  // Commande groupée et repas planifié aussi : on reste dans l'appli, avec la barre du bas (écran validé le 25/12).
  if (/^\/(colis|suivi|commande|groupe|hors-ligne)(\/|$)/.test(pathname) || /^\/r\/[^/]+\/(groupe|planifier)$/.test(pathname)) return <AppShell>{children}</AppShell>;
  // Borne de commande ouverte (/borne/<lien>) : plein écran, sans logo ; la borne a ses propres écrans.
  if (/^\/borne\/k[A-Za-z0-9]+(\/|$)/.test(pathname)) return <main id="contenu">{children}</main>;
  // Borne de commande, tablette d'avis et QR code d'une table : aucun lien vers le reste du site (le client ne doit pas
  // en sortir). À table, la carte reste en plein écran sur téléphone, comme dans l'application.
  if (/^\/(borne|avis|t)(\/|$)/.test(pathname)) {
    const seated = /^\/t\//.test(pathname);
    return (
      <>
        <header className={`relative flex justify-center px-4 pt-5 ${seated ? "max-sm:pb-3" : ""}`}>
          <Logo size="sm" />
          <LanguageSwitch className="absolute right-4 top-5" />
        </header>
        <main id="contenu" className={`mx-auto max-w-6xl px-4 ${seated ? "pb-6 sm:py-5" : "py-5"}`}>{children}</main>
      </>
    );
  }
  // Lien de position reçu par le destinataire d'un colis : le logo seul, sans liens vers le reste du site.
  if (/^\/position(\/|$)/.test(pathname))
    return (
      <>
        <header className="relative flex justify-center px-4 pt-6">
          <Logo size="sm" />
          <LanguageSwitch className="absolute right-4 top-6" />
        </header>
        <main id="contenu" className="mx-auto max-w-md px-4 py-6">{children}</main>
      </>
    );
  // Carte d'un restaurant (aussi depuis le QR code d'une table) et caisse prennent toute la largeur sur ordinateur.
  const width = /^\/(r|t)(\/|$)/.test(pathname) ? "max-w-6xl" : "max-w-2xl";
  // Sur téléphone, la carte d'un restaurant et sa caisse s'ouvrent comme dans l'application, sans l'en-tête ni le
  // pied du site (caisse validée le 25/12 : le texte légal une seule fois, sous le bouton).
  const app = /^\/r\/[^/]+(\/commande)?$/.test(pathname);

  return (
    <>
      <header className={`glass hairline-b sticky top-0 z-40 ${app ? "max-sm:hidden" : ""}`}>
        <div className={`mx-auto flex ${width} items-center justify-between px-4 py-3`}>
          <Link href="/" aria-label={t("Zedeka, accueil")} className="hit shrink-0">
            {/* Sur petit écran, le symbole seul laisse la place aux liens et au choix de la langue. */}
            <span className="max-[420px]:hidden">
              <Logo size="sm" />
            </span>
            <LogoMark className="hidden h-8 w-8 max-[420px]:block" />
          </Link>
          <span className="flex items-center gap-4 whitespace-nowrap text-[15px] text-emerald-700 sm:gap-5">
            <Link href="/suivi" className="hit">
              <span className="sm:hidden">{t("Suivi")}</span>
              <span className="hidden sm:inline">{t("Suivre une commande")}</span>
            </Link>
            <Link href="/app" className="hit font-semibold">
              {t("Mon espace")}
            </Link>
            <LanguageSwitch />
          </span>
        </div>
      </header>
      <main id="contenu" className={`mx-auto ${width} px-4 ${app ? "pb-6 sm:py-6" : "py-6"}`}>{children}</main>
      <footer className={`hairline-t mt-6 ${app ? "max-sm:hidden" : ""}`}>
        <nav aria-label={t("Informations légales")} className={`mx-auto ${width} px-4 py-5`}>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-stone-600">
            {LEGAL_LINKS.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="underline-offset-2 hover:underline" aria-current={pathname === l.href ? "page" : undefined}>
                  {t(l.label)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </footer>
    </>
  );
}
