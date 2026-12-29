"use client";

import { Icon, type IconName } from "@/components/panel/icons";
import { ErrorNote, Loading, PageHeader } from "@/components/panel/ui";
import type { Me } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { restaurantFetch } from "@/lib/restaurant";
import { InterestButton, useToolInterests, type ToolCode } from "@/components/panel/ToolInterest";
import { useRestaurant } from "../useRestaurant";

type Tool = { label: string; hint: string; icon: IconName; on: boolean; tool: ToolCode };

// Outils pas encore ouverts pour ce commerce, réunis ici au lieu d'un bandeau rouge « pas activée » sur chaque page
// (écran validé le 25/12). « Ça m'intéresse » est noté chez Zedeka : l'équipe voit qui attend quoi (page Services de l'admin).
export default function RestaurantSoonPage() {
  const t = useT();
  const { data, error } = useRestaurant<Me>("/me");
  const interests = useToolInterests(restaurantFetch);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const tools: Tool[] = [
    { label: "Avis des clients", hint: "Une tablette où les clients laissent une note.", icon: "comment", on: !!data.feedbackEnabled, tool: "FEEDBACK" },
    { label: "Réservations", hint: "Les clients réservent une table.", icon: "clock", on: !!data.reservationsEnabled, tool: "RESERVATIONS" },
    { label: "Vente en live", hint: "Montrer vos plats en vidéo et prendre les commandes.", icon: "reel", on: !!data.liveEnabled, tool: "LIVE" },
    { label: "Gestion du stock", hint: "Entrées, pertes, inventaire et alertes, même sans Internet.", icon: "box", on: !!data.stockEnabled, tool: "STOCK" },
    { label: "Stock de cuisine", hint: "Huile, œufs, farine : achats, sorties vers la cuisine, pertes et bilan.", icon: "box", on: !!data.kitchenStockEnabled || data.kind === "SHOP", tool: "KITCHEN_STOCK" },
    { label: "Vidéos Nouveautés", hint: "Vos vidéos sur la page Nouveautés de l'appli.", icon: "sound", on: !!data.reelsEnabled, tool: "REELS" },
    { label: "Solde Zedeka", hint: "Paiements des clients avec leur solde Zedeka.", icon: "wallet", on: false, tool: "WALLET" },
  ];
  const soon = tools.filter((x) => !x.on);
  return (
    <div className="space-y-4">
      <PageHeader icon="grid" title="Bientôt sur Zedeka" description="Ces outils ne sont pas encore ouverts pour votre commerce." />
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {soon.map((x) => (
          <li key={x.label} className="flex flex-col rounded-xl border border-stone-200 bg-surface p-4">
            <span className="grid h-10 w-10 place-items-center rounded-lg bg-stone-100 text-stone-600">
              <Icon name={x.icon} className="h-5 w-5" />
            </span>
            <p className="mt-3 font-semibold">{t(x.label)}</p>
            <p className="mt-0.5 flex-1 text-sm text-stone-500">{t(x.hint)}</p>
            <InterestButton tool={x.tool} asked={interests.tools.includes(x.tool)} onAsk={interests.ask} label="Ça m'intéresse" className="mt-3 rounded-lg border border-emerald-200 py-2 text-center text-sm hover:bg-emerald-50" />
          </li>
        ))}
      </ul>
      {interests.error && <ErrorNote message={interests.error} />}
    </div>
  );
}
