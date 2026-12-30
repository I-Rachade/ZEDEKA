"use client";

import { useState } from "react";
import {
  SHOP_CATEGORIES,
  type AdminRestaurant,
  type CommerceKind,
} from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n";
import { fcfa } from "@/lib/api";
import { input } from "../ui";

// Modules en option du commerce, éteints par défaut : l'équipe les allume ici (src/modules.ts côté serveur).
type ModuleKey =
  | "kioskEnabled"
  | "counterEnabled"
  | "reservationsEnabled"
  | "feedbackEnabled"
  | "whatsappEnabled"
  | "liveEnabled"
  | "stockEnabled"
  | "kitchenStockEnabled"
  | "watchesEnabled";
const MODULES: { key: ModuleKey; label: string; hint: string }[] = [
  {
    key: "counterEnabled",
    label: "Caisse comptoir",
    hint: "Saisir la vente ou la commande d'un client présent, encaissée au comptoir.",
  },
  {
    key: "kioskEnabled",
    label: "Borne de commande",
    hint: "Une tablette où le client commande seul et paie au comptoir.",
  },
  {
    key: "reservationsEnabled",
    label: "Réservations",
    hint: "Réservations de table notées par l'équipe.",
  },
  {
    key: "feedbackEnabled",
    label: "Tablette d'avis",
    hint: "Le client note le commerce sur une tablette ; avis privés.",
  },
  {
    key: "whatsappEnabled",
    label: "Commande WhatsApp",
    hint: "Le robot WhatsApp propose ce commerce, ses plats et leurs photos. Seulement avec l'accord écrit du commerce.",
  },
  {
    key: "liveEnabled",
    label: "Vente en live",
    hint: "Pendant un live TikTok, le commerce note les acheteurs ; chacun reçoit un code à écrire au WhatsApp de Zedeka, qui livre.",
  },
  {
    key: "stockEnabled",
    label: "Stock des articles vendus",
    hint: "Page Stock : entrées avec prix d'achat, pertes, inventaire, alertes et historique ; aussi hors ligne.",
  },
  {
    key: "kitchenStockEnabled",
    label: "Stock de cuisine",
    hint: "Ingrédients (huile, œufs, farine…) : achats, sorties vers la cuisine, pertes, inventaire et bilan ; aussi hors ligne.",
  },
  {
    key: "watchesEnabled",
    label: "Montres des serveurs",
    hint: "Montre connectée (Android ou Apple) attribuée à un serveur : elle vibre et affiche les appels et demandes de ses tables.",
  },
];

// Type de commerce dans les formulaires de l'admin : restaurant ou boutique (avec sa catégorie), et la
// vérification des nouveaux articles par l'équipe, et les vidéos Nouveautés. Les valeurs partent avec le
// formulaire (kind, shopCategory, reviewNewItems, reelsEnabled) ; commerceBody les lit.
export function CommerceKindFields({
  initial,
  fixedKind,
}: {
  // Fixé : le type ne se choisit pas (page Restaurants ou page Boutiques). Un commerce est l'un ou l'autre.
  fixedKind?: CommerceKind;
  initial?: Pick<
    AdminRestaurant,
    | "kind"
    | "shopCategory"
    | "reviewNewItems"
    | "reelsEnabled"
    | "liveFeeMode"
    | "liveCommissionRate"
    | "liveMonthlyFee"
    | "onlineOrders"
    | ModuleKey
  >;
}) {
  const [kind, setKind] = useState<CommerceKind>(fixedKind ?? initial?.kind ?? "RESTAURANT");
  // Partenaire « sur place seulement » : pas proposé aux clients en ligne, mais QR de table, borne, caisse et espace
  // commerce marchent. Livraison et commande en ligne par défaut.
  const [online, setOnline] = useState(initial?.onlineOrders ?? true);
  const t = useT();
  return (
    <fieldset className="grid gap-2 rounded-lg border border-stone-200 p-3 text-sm sm:col-span-2 sm:grid-cols-2">
      <legend className="px-1 font-medium">{fixedKind ? t("Réglages du commerce") : t("Type de commerce")}</legend>
      <div className="sm:col-span-2">
        <p className="mb-1 font-medium">{t("Mode du partenaire")}</p>
        <input type="hidden" name="onlineOrders" value={online ? "on" : "off"} />
        <div role="radiogroup" aria-label={t("Mode du partenaire")} className="grid gap-2 sm:grid-cols-2">
          {[
            { value: true, label: t("Livraison et commande en ligne"), hint: t("Visible dans l'appli client : livraison, à emporter, WhatsApp, plus le sur place.") },
            { value: false, label: t("Partenaire sur place seulement"), hint: t("Pas dans l'appli client ni de livraison. QR de table, borne, caisse et espace commerce marchent.") },
          ].map((o) => (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={online === o.value}
              onClick={() => setOnline(o.value)}
              className={`min-h-11 rounded-lg border p-3 text-left ${online === o.value ? "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600" : "border-stone-200"}`}
            >
              <span className="block font-semibold">{o.label}</span>
              <span className="block text-xs text-stone-500">{o.hint}</span>
            </button>
          ))}
        </div>
      </div>
      {fixedKind ? (
        <input type="hidden" name="kind" value={fixedKind} />
      ) : (
      <select
        name="kind"
        value={kind}
        onChange={(e) => setKind(e.target.value as CommerceKind)}
        className={input}
        aria-label={t("Type de commerce")}
      >
        <option value="RESTAURANT">{t("Restaurant")}</option>
        <option value="SHOP">{t("Boutique")}</option>
      </select>
      )}
      {kind === "SHOP" && (
        <select
          name="shopCategory"
          required
          defaultValue={initial?.shopCategory ?? ""}
          className={input}
          aria-label={t("Catégorie de la boutique")}
        >
          <option value="" disabled>
            {t("Catégorie de la boutique")}
          </option>
          {SHOP_CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.emoji} {t(c.label)}
            </option>
          ))}
        </select>
      )}
      <label className="flex items-start gap-2 sm:col-span-2">
        <input
          name="reviewNewItems"
          type="checkbox"
          defaultChecked={initial?.reviewNewItems ?? false}
          className="mt-1"
        />
        <span>
          {t("Vérifier les nouveaux articles")}
          <span className="block text-xs text-stone-500">
            {t(
              "Un article ajouté par le commerce reste masqué jusqu'à ce que l'équipe le rende disponible.",
            )}
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 sm:col-span-2">
        <input
          name="reelsEnabled"
          type="checkbox"
          defaultChecked={initial?.reelsEnabled ?? false}
          className="mt-1"
        />
        <span>
          {t("Vidéos Nouveautés")}
          <span className="block text-xs text-stone-500">
            {t(
              "Le commerce publie lui-même ses vidéos dans l'onglet Nouveautés, 10 au plus. Désactivé : ses vidéos disparaissent du fil.",
            )}
          </span>
        </span>
      </label>
      <p className="pt-1 font-medium sm:col-span-2">{t("Modules en option")}</p>
      {MODULES.map((m) => (
        <label key={m.key} className="flex items-start gap-2">
          <input
            name={m.key}
            type="checkbox"
            defaultChecked={initial?.[m.key] ?? false}
            className="mt-1"
          />
          <span>
            {t(m.label)}
            <span className="block text-xs text-stone-500">{t(m.hint)}</span>
          </span>
        </label>
      ))}
      <p className="pt-1 font-medium sm:col-span-2">{t("Tarif de la vente en live")}</p>
      <select
        name="liveFeeMode"
        defaultValue={initial?.liveFeeMode ?? "COMMISSION"}
        className={input}
        aria-label={t("Tarif de la vente en live")}
      >
        <option value="COMMISSION">{t("Commission sur les ventes du live")}</option>
        <option value="FIXED">{t("Forfait mensuel")}</option>
      </select>
      <div className="grid grid-cols-2 gap-2">
        <label>
          {t("Commission (%)")}
          <input
            name="liveCommissionRate"
            type="number"
            min={5}
            max={50}
            defaultValue={initial?.liveCommissionRate ?? 10}
            className={input}
          />
        </label>
        <label>
          {t("Forfait (F / mois)")}
          <input
            name="liveMonthlyFee"
            type="number"
            min={0}
            max={1000000}
            defaultValue={initial?.liveMonthlyFee ?? ""}
            className={input}
          />
        </label>
      </div>
    </fieldset>
  );
}

export function commerceBody(f: FormData) {
  const kind = (f.get("kind") as CommerceKind | null) ?? "RESTAURANT";
  return {
    kind,
    shopCategory:
      kind === "SHOP" ? String(f.get("shopCategory") || "") || null : null,
    reviewNewItems: f.get("reviewNewItems") === "on",
    reelsEnabled: f.get("reelsEnabled") === "on",
    onlineOrders: f.get("onlineOrders") !== "off",
    ...Object.fromEntries(MODULES.map((m) => [m.key, f.get(m.key) === "on"])),
    liveFeeMode: f.get("liveFeeMode") === "FIXED" ? "FIXED" : "COMMISSION",
    liveCommissionRate: Number(f.get("liveCommissionRate") ?? 10) || 0,
    liveMonthlyFee: String(f.get("liveMonthlyFee") ?? "").trim() ? Number(f.get("liveMonthlyFee")) : null,
  };
}

export function kindLabel(
  r: Pick<AdminRestaurant, "kind" | "shopCategory">,
  t: (s: string) => string,
) {
  if (r.kind !== "SHOP") return t("Restaurant");
  const c = SHOP_CATEGORIES.find((x) => x.key === r.shopCategory);
  return c ? `${t("Boutique")} · ${c.emoji} ${t(c.label)}` : t("Boutique");
}

// Ce que paie le restaurant : abonnement fixe, commission (anciens restaurants), ou les deux.
export function pricing(r: AdminRestaurant, t: T) {
  const parts = [
    r.plan === "PRO" && "Pro",
    r.plan === "FREE" && t("Free, livraisons à la course"),
    r.subscriptionFee !== null && t("abonnement {amount}/mois", { amount: fcfa(r.subscriptionFee) }),
    r.proAdvised && t("Pro conseillé"),
    t("commission {rate} %", { rate: Math.max(r.commissionRate, 5) }),
  ];
  return parts.filter(Boolean).join(" · ");
}

