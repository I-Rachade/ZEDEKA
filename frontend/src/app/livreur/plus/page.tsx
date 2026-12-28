"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/panel/icons";
import { InterestButton, useToolInterests, type ToolCode } from "@/components/panel/ToolInterest";
import { card, TopBar } from "@/app/app/ui";
import { driverFetch, type DriverChallenge } from "@/lib/driver";
import { useT } from "@/lib/i18n/client";
import { useDriver } from "../DriverShell";

type Item = { href: string; icon: IconName; title: string; sub: string };
type Soon = { tool: ToolCode; icon: IconName; title: string };

// « Plus » du livreur (écran validé le 25/12) : les pages secondaires rangées en Disponibles, Sur demande et Bientôt.
// Ce qui n'est pas ouvert pour ce livreur est grisé avec « Me prévenir » au lieu d'ouvrir une page vide.
export default function DriverMore() {
  const t = useT();
  const driver = useDriver().current;
  const interests = useToolInterests(driverFetch);
  const [missions, setMissions] = useState<boolean | null>(null);
  const [challenges, setChallenges] = useState<boolean | null>(null);
  const [wallet, setWallet] = useState<boolean | null>(null);
  useEffect(() => {
    driverFetch<{ codes: string[]; active: unknown[] }>("/missions").then((m) => setMissions(m.codes.length > 0 || m.active.length > 0), () => setMissions(false));
    driverFetch<DriverChallenge[]>("/challenges").then((c) => setChallenges(c.length > 0), () => setChallenges(false));
    driverFetch<{ enabled: boolean }>("/wallet").then((w) => setWallet(w.enabled), () => setWallet(false));
  }, []);
  const ready = missions !== null && challenges !== null && wallet !== null;
  const zedActive = driver?.zed?.status === "ACTIVE";

  const available: Item[] = [
    { href: "/livreur/favoris", icon: "heart", title: "Restaurants qui me préfèrent", sub: "Vous êtes proposé en premier" },
    { href: "/livreur/zed", icon: "rider", title: "Mode Zed", sub: "Moto-taxi en plus des livraisons" },
    ...(zedActive ? [{ href: "/livreur/ecole", icon: "user" as IconName, title: "Transport scolaire", sub: "Conducteur attitré" }] : []),
    { href: "/recharge", icon: "fire", title: "Recharge et échange de batterie", sub: "Stations Zedeka" },
    ...(challenges ? [{ href: "/livreur/defis", icon: "chart" as IconName, title: "Défis et bonus", sub: "Vos défis en cours" }] : []),
    ...(missions ? [{ href: "/livreur/missions", icon: "box" as IconName, title: "Missions", sub: "Gaz, lessive, courses…" }] : []),
    ...(wallet ? [{ href: "/livreur/solde", icon: "wallet" as IconName, title: "Solde Zedeka", sub: "Vos paiements" }] : []),
  ];
  const onDemand: Item[] = [
    { href: "/livreur/assurance", icon: "shield", title: "Assurance et micro-crédit", sub: "Avec nos partenaires" },
    { href: "/livreur/moto", icon: "rider", title: "Louer une moto Zedeka", sub: "Moto du jour ou leasing" },
  ];
  const soon: Soon[] = [
    ...(challenges === false ? [{ tool: "CHALLENGES" as ToolCode, icon: "chart" as IconName, title: "Défis et bonus" }] : []),
    ...(missions === false ? [{ tool: "MISSIONS" as ToolCode, icon: "menu" as IconName, title: "Missions (gaz, lessive…)" }] : []),
    ...(wallet === false ? [{ tool: "WALLET" as ToolCode, icon: "wallet" as IconName, title: "Solde Zedeka" }] : []),
  ];

  const group = (title: string, children: React.ReactNode) => (
    <section className="space-y-2">
      <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t(title)}</h2>
      <ul className={`${card} divide-y divide-stone-100`}>{children}</ul>
    </section>
  );
  const row = (i: Item) => (
    <li key={i.href}>
      <Link href={i.href} className="flex min-h-14 items-center gap-3 px-4 py-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
          <Icon name={i.icon} className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{t(i.title)}</span>
          <span className="block text-[13px] text-stone-500">{t(i.sub)}</span>
        </span>
        <Icon name="chevron" className="h-4 w-4 text-stone-400" />
      </Link>
    </li>
  );

  return (
    <div className="min-h-screen pb-28">
      <TopBar title="Plus" back="/livreur/profil" />
      <div className="space-y-5 p-4">
        {group("Disponibles", available.map(row))}
        {group("Sur demande", onDemand.map(row))}
        {ready && soon.length > 0 &&
          group(
            "Bientôt",
            soon.map((s) => (
              <li key={s.tool} className="flex min-h-14 items-center gap-3 px-4 py-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-stone-100 text-stone-500">
                  <Icon name={s.icon} className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1 text-stone-600">{t(s.title)}</span>
                <InterestButton tool={s.tool} asked={interests.tools.includes(s.tool)} onAsk={interests.ask} />
              </li>
            )),
          )}
        {interests.error && <p className="text-sm text-red-700">{interests.error}</p>}
      </div>
    </div>
  );
}
