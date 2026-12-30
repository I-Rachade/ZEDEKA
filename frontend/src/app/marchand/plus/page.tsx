"use client";

import Link from "next/link";
import { card, TopBar } from "@/app/app/ui";
import { Icon, type IconName } from "@/components/panel/icons";
import { useT } from "@/lib/i18n/client";
import { merchantFetch } from "@/lib/merchant";
import { LocalServerCard } from "@/components/panel/LocalServerCard";
import { InterestButton, useToolInterests, type ToolCode } from "@/components/panel/ToolInterest";
import { useMerchant } from "../MerchantShell";

type Row = { label: string; hint: string; icon: IconName; href?: string; tool?: ToolCode };

// Page « Plus » de l'appli marchand : ce qui marche déjà, puis ce qui arrive bientôt.
export default function MerchantMorePage() {
  const t = useT();
  const { me } = useMerchant();
  const m = me?.merchant;
  // « Me prévenir » : la demande est notée chez Zedeka, l'équipe voit quels marchands attendent quel outil
  // (page Services de l'admin ; écran validé le 25/12).
  const interests = useToolInterests(merchantFetch);
  const live = !!m?.liveEnabled && !!m?.active;
  const ready: Row[] = [
    { label: "Appeler Zedeka", hint: "Appel dans l'appli, numéro caché", icon: "phone", href: "/marchand/appels" },
    { label: "Caisse", hint: "Vendre en boutique", icon: "bag", href: "/marchand/caisse" },
    { label: "Imprimantes", hint: "Reçus de la caisse", icon: "print", href: "/marchand/imprimantes" },
    { label: "Stock", hint: "Mes articles", icon: "grid", href: "/marchand/stock" },
    { label: "Mes livreurs", hint: "Favoris en premier", icon: "heart", href: "/marchand/livreurs" },
    ...(live ? [{ label: "Vente en live", hint: "Vendre en vidéo", icon: "reel" as IconName, href: "/marchand/live" }] : []),
  ];
  const soon: Row[] = [
    ...(live ? [] : [{ label: "Vente en live", hint: "Vendre en vidéo", icon: "reel" as IconName, tool: "LIVE" as ToolCode }]),
    { label: "Entrepôt Zedeka", hint: "Stocker chez nous", icon: "box", tool: "WAREHOUSE" },
    { label: "Solde Zedeka", hint: "Payer et recevoir", icon: "wallet", tool: "WALLET" },
  ];
  return (
    <div>
      <TopBar title="Plus" back="/marchand" />
      <div className="space-y-5 px-4 pb-8 pt-4">
        <section>
          <h2 className="px-1 pb-2 text-[13px] font-semibold text-stone-500">{t("Disponibles")}</h2>
          <ul className={`${card} divide-y divide-stone-100 overflow-hidden`}>
            {ready.map((r) => (
              <li key={r.label}>
                <Link href={r.href!} className="flex items-center gap-3 p-3 active:bg-stone-50">
                  <RowIcon icon={r.icon} />
                  <RowText label={r.label} hint={r.hint} />
                  <Icon name="chevron" className="h-4 w-4 text-stone-400" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="px-1 pb-2 text-[13px] font-semibold text-stone-500">{t("Bientôt")}</h2>
          <ul className={`${card} divide-y divide-stone-100 overflow-hidden`}>
            {soon.map((r) => (
              <li key={r.label} className="flex items-center gap-3 p-3">
                <RowIcon icon={r.icon} muted />
                <RowText label={r.label} hint={r.hint} muted />
                <InterestButton tool={r.tool!} asked={interests.tools.includes(r.tool!)} onAsk={interests.ask} />
              </li>
            ))}
          </ul>
          {interests.error && (
            <p role="alert" className="mt-2 px-1 text-sm text-red-700">
              {interests.error}
            </p>
          )}
        </section>
        <LocalServerCard intro="Si votre boutique a un serveur local, l'appli peut passer par lui : la caisse et le stock marchent alors sans Internet." />
      </div>
    </div>
  );
}

function RowIcon({ icon, muted = false }: { icon: IconName; muted?: boolean }) {
  return (
    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${muted ? "bg-stone-100 text-stone-500" : "bg-emerald-50 text-emerald-700"}`}>
      <Icon name={icon} className="h-5 w-5" />
    </span>
  );
}

function RowText({ label, hint, muted = false }: { label: string; hint: string; muted?: boolean }) {
  const t = useT();
  return (
    <span className="min-w-0 flex-1">
      <span className={`block font-semibold ${muted ? "text-stone-600" : ""}`}>{t(label)}</span>
      <span className="block text-[13px] text-stone-500">{t(hint)}</span>
    </span>
  );
}
