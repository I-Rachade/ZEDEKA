"use client";

import type { AdminRestaurant } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";

// Pastilles « le commerce verra-t-il la commande ? » (src/restaurantReach.ts côté API), sur les pages Restaurants,
// Boutiques et Partenaires. Sans accès : personne ne peut ouvrir l'espace. Écran fermé : accès, mais ni écran ouvert
// depuis 10 min ni notifications ; une nouvelle commande y déclenche l'alarme « Commerce à appeler ».
export function ReachBadges({ r }: { r: AdminRestaurant }) {
  const t = useT();
  if (!r.active || r.hasAccess === undefined) return null;
  const pill = "ml-1 inline-block rounded-full px-2 py-1 text-xs font-medium";
  if (!r.hasAccess) return <span className={`${pill} bg-red-100 text-red-800`}>{t("Sans accès : à appeler")}</span>;
  const seen = r.lastSeenAt ? new Date(r.lastSeenAt).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : null;
  return (
    <>
      {r.reachable === false && (
        <span className={`${pill} bg-orange-100 text-orange-900`} title={seen ? t("Écran vu le {time}", { time: seen }) : t("Écran jamais ouvert")}>
          {t("Écran fermé : à appeler")}
        </span>
      )}
      {!r.notified && <span className={`${pill} bg-amber-100 text-amber-900`}>{t("Notifications non activées")}</span>}
    </>
  );
}
