"use client";

import Link from "next/link";
import { LogoMark } from "@/components/Logo";
import { Icon } from "@/components/panel/icons";
import { LanguageSwitch, useT } from "@/lib/i18n/client";

// Bandeau vert commun aux connexions (client, livreur, restaurant et commerce), écrans validés le 25/12 : logo, langue,
// l'espace où l'on est et une phrase d'accueil. Le formulaire passe dessous dans une carte qui le chevauche (AuthCard).
export function AuthHero({ space, title, back }: { space: string; title: string; back?: string }) {
  const t = useT();
  return (
    <header className="rounded-b-[28px] bg-[#0f7a4a] px-5 pb-16 pt-[calc(1.25rem+env(safe-area-inset-top))] text-white">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {back && (
            <Link href={back} aria-label={t("Retour")} className="-ml-1 grid h-10 w-10 place-items-center rounded-full bg-white/15">
              <Icon name="back" className="h-5 w-5" />
            </Link>
          )}
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-white">
            <LogoMark className="h-7 w-7" />
          </span>
          <b className="font-display text-[20px]">zedeka</b>
        </div>
        <LanguageSwitch dark />
      </div>
      <p className="mt-6 text-[13px] text-white/85">{t(space)}</p>
      <h1 className="mt-1 text-[26px] font-bold leading-tight">{t(title)}</h1>
    </header>
  );
}

export function AuthCard({ children }: { children: React.ReactNode }) {
  return <div className="relative mx-4 -mt-11 rounded-[20px] bg-surface p-5 shadow-[0_8px_30px_rgb(0_0_0/0.08)]">{children}</div>;
}
