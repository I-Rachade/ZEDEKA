"use client";

import Link from "next/link";
import { useCallback } from "react";
import { Icon, type IconName } from "@/components/panel/icons";
import { InterestButton, useToolInterests, type ToolCode } from "@/components/panel/ToolInterest";
import { customerFetch, useSession } from "@/lib/customer";
import { useT } from "@/lib/i18n/client";
import { ServiceTrio } from "./ServiceCards";
import { TopBar } from "./ui";

type Soon = { tool: ToolCode; title: string; icon: IconName };

// Service pas encore ouvert (écran validé le 25/12) : au lieu d'une page vide, la page Services avec ce qui marche
// en grand (« Disponibles ») et, en bas, ce qui arrive (« Bientôt ») avec « Me prévenir ». L'équipe voit les
// clients intéressés dans l'admin (page Services).
export default function ComingSoon({ items, back = "/app" }: { items: Soon[]; back?: string }) {
  const t = useT();
  const session = useSession();
  const fetcher = useCallback(<T,>(path: string, init?: { method?: string; body?: unknown }) => customerFetch<T>(path, init), []);
  const interests = useToolInterests(session ? fetcher : noFetch);

  return (
    <div className="pb-28">
      <TopBar title="Services" back={back} />
      <div className="space-y-5 px-4 pt-4">
        <section className="space-y-2">
          <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Disponibles")}</h2>
          <ServiceTrio tile big />
        </section>
        <section className="space-y-2" aria-label={t("Bientôt")}>
          <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Bientôt")}</h2>
          <ul className="divide-y divide-stone-100 overflow-hidden rounded-2xl bg-surface shadow-sm">
            {items.map((s) => (
              <li key={s.tool} className="flex items-center gap-3 px-4 py-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-stone-100 text-stone-500">
                  <Icon name={s.icon} className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-stone-600">{t(s.title)}</span>
                {session ? (
                  <InterestButton tool={s.tool} asked={interests.tools.includes(s.tool)} onAsk={interests.ask} />
                ) : (
                  <Link href={`/app/connexion?suite=${encodeURIComponent(typeof window === "undefined" ? back : window.location.pathname)}`} className="text-[14px] font-semibold text-emerald-700">
                    {t("Me prévenir")}
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {interests.error && <p className="text-sm text-red-700">{interests.error}</p>}
        </section>
      </div>
    </div>
  );
}

const noFetch = <T,>(): Promise<T> => Promise.resolve({ tools: [] } as T);
