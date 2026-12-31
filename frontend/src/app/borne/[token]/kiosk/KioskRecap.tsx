"use client";

import { useEffect, useState } from "react";
import { checkPromo, fcfa, type KioskMode, type Restaurant } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { thumbOf } from "@/lib/media";
import { dishArt } from "@/lib/pattern";
import { describe, fromPrice, unitPrice } from "@/app/r/[slug]/useRestaurantCart";
import type { KioskCart } from "./KioskMenu";
import PromoScanner from "./PromoScanner";
import { kindOf, ofKind, quickPick } from "./suggest";

export type AppliedPromo = { code: string; discount: number; label: string };

// Récapitulatif : quantités, dernier dessert proposé, code promo (tapé ou scanné), prénom facultatif, total. Le code
// est vérifié par le serveur (même règle qu'à la commande) et revérifié si le panier change.
export default function KioskRecap({
  restaurant,
  cart,
  mode,
  onMode,
  promo,
  onPromo,
  firstName,
  onFirstName,
  submitting,
  error,
  onBack,
  onSubmit,
}: {
  restaurant: Restaurant;
  cart: KioskCart;
  mode: KioskMode;
  onMode: (m: KioskMode) => void;
  promo: AppliedPromo | null;
  onPromo: (p: AppliedPromo | null) => void;
  firstName: string;
  onFirstName: (v: string) => void;
  submitting: boolean;
  error: string | null;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState(promo?.code ?? "");
  const [checking, setChecking] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const inCart = new Set(cart.lines.map((l) => l.item.id));
  const hasDessert = cart.lines.some((l) => kindOf(l.item) === "dessert");
  const dessert = hasDessert ? undefined : ofKind(restaurant.menuItems, "dessert", inCart, restaurant.popularIds).find((m) => quickPick(m) && (mode === "SUR_PLACE" || !m.onSiteOnly));
  const onSiteOnly = mode === "A_EMPORTER" ? cart.lines.filter((l) => l.item.onSiteOnly) : [];
  const discount = Math.min(promo?.discount ?? 0, cart.subtotal);
  const total = cart.subtotal - discount;

  async function apply(raw: string) {
    const value = raw.trim().toUpperCase();
    setCode(value);
    if (!value) return;
    setChecking(true);
    setPromoError(null);
    try {
      const r = await checkPromo({ code: value, restaurantSlug: restaurant.slug, subtotal: cart.subtotal, deliveryFee: 0, fulfillment: "PICKUP", paymentMethod: "CASH", onSite: true });
      onPromo({ code: r.code, discount: r.discount, label: r.label });
    } catch (err) {
      onPromo(null);
      setPromoError((err as Error).message);
    } finally {
      setChecking(false);
    }
  }

  // Panier changé : la remise est recalculée (un minimum de commande peut ne plus être atteint).
  const applied = promo?.code;
  useEffect(() => {
    if (applied) void apply(applied);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seulement quand le montant change
  }, [cart.subtotal]);

  return (
    <div className="relative flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3">
        <button type="button" onClick={onBack} className="font-semibold text-emerald-700">
          ← {t("Continuer")}
        </button>
        <h1 className="min-w-0 flex-1 text-center text-lg font-bold">{t("Ma commande")}</h1>
        <div role="group" className="flex rounded-full bg-stone-100 p-1 text-sm font-semibold">
          {(["SUR_PLACE", "A_EMPORTER"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => onMode(m)} className={`rounded-full px-3 py-1.5 ${mode === m ? "bg-emerald-700 text-white" : "text-stone-600"}`}>
              {m === "SUR_PLACE" ? `🍽️ ${t("Sur place")}` : `🥡 ${t("À emporter")}`}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <ul className="divide-y divide-stone-100 rounded-2xl bg-white px-4 ring-1 ring-stone-200">
          {cart.lines.map((l) => (
            <li key={l.key} className="flex items-center gap-3 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant */}
              <img src={l.item.imageUrl ? thumbOf(l.item.imageUrl) : dishArt(l.item.name, l.item.category)} alt="" className="h-14 w-14 rounded-xl object-cover" />
              <p className="min-w-0 flex-1 font-semibold leading-tight">{describe(l)}</p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => cart.change(l.key, -1)} aria-label={t("Retirer")} className="grid h-10 w-10 place-items-center rounded-full border border-stone-300 text-xl">
                  −
                </button>
                <span className="w-6 text-center text-lg font-bold tabular-nums">{l.quantity}</span>
                <button type="button" onClick={() => cart.change(l.key, 1)} aria-label={t("Ajouter")} className="grid h-10 w-10 place-items-center rounded-full border border-stone-300 text-xl">
                  +
                </button>
              </div>
              <span className="w-24 text-right font-bold tabular-nums">{fcfa(unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity)}</span>
            </li>
          ))}
        </ul>

        {dessert && (
          <div className="flex items-center gap-3 rounded-2xl bg-orange-50 p-3 ring-1 ring-orange-100">
            {/* eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant */}
            <img src={dessert.imageUrl ? thumbOf(dessert.imageUrl) : dishArt(dessert.name, dessert.category)} alt="" className="h-12 w-12 rounded-xl object-cover" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">{t("Un petit dessert ?")}</p>
              <p className="text-sm text-stone-600">
                {dessert.name} · {fcfa(fromPrice(dessert))}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const pick = quickPick(dessert);
                if (pick) cart.add(dessert, pick.variantId, [], 1, pick.choices);
              }}
              className="rounded-full bg-emerald-700 px-4 py-2 font-semibold text-white"
            >
              + {t("Ajouter")}
            </button>
          </div>
        )}

        <section className="rounded-2xl border-2 border-dashed border-emerald-600 bg-emerald-50/60 p-4">
          <p className="font-bold">🎁 {t("Code promo")}</p>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void apply(code);
            }}
          >
            <input
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                if (promo) onPromo(null);
                setPromoError(null);
              }}
              maxLength={30}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t("Tapez votre code")}
              className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-4 py-3 text-lg font-semibold uppercase"
            />
            {code && !promo ? (
              <button disabled={checking} className="rounded-xl bg-emerald-700 px-5 font-semibold text-white disabled:opacity-60">
                {checking ? "…" : t("Valider")}
              </button>
            ) : (
              <button type="button" onClick={() => setScan(true)} className="rounded-xl bg-emerald-700 px-5 font-semibold text-white">
                📷 {t("Scanner")}
              </button>
            )}
          </form>
          {promo && (
            <p className="mt-2 text-sm font-semibold text-emerald-800">
              ✓ {t("Code accepté : {label}", { label: promo.label })} (−{fcfa(discount)})
            </p>
          )}
          {promoError && <p className="mt-2 text-sm text-red-700">{promoError}</p>}
        </section>

        <label className="block">
          <span className="font-semibold">{t("Votre prénom")}</span> <span className="text-sm text-stone-500">({t("facultatif, pour vous appeler")})</span>
          <input value={firstName} onChange={(e) => onFirstName(e.target.value)} maxLength={80} autoComplete="off" placeholder={t("Ex. Kofi")} className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-lg" />
        </label>
        <p className="text-xs text-stone-500">{t("En validant, vous acceptez les conditions d'utilisation de Zedeka.")}</p>
      </div>

      <footer className="space-y-1 border-t border-stone-200 bg-white p-4">
        {discount > 0 && (
          <>
            <p className="flex justify-between text-stone-500">
              <span>{t("Sous-total")}</span>
              <span className="tabular-nums">{fcfa(cart.subtotal)}</span>
            </p>
            <p className="flex justify-between font-semibold text-emerald-700">
              <span>{t("Promo {code}", { code: promo!.code })}</span>
              <span className="tabular-nums">−{fcfa(discount)}</span>
            </p>
          </>
        )}
        <p className="flex justify-between text-2xl font-extrabold">
          <span>{t("Total")}</span>
          <span className="tabular-nums">{fcfa(total)}</span>
        </p>
        {!restaurant.availability.open && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">{restaurant.availability.reason || t("Fermé pour le moment.")}</p>}
        {onSiteOnly.length > 0 && (
          <p className="rounded-xl bg-amber-50 p-3 text-amber-900">{t("{name} est servi sur place uniquement. Choisissez « Sur place » ou retirez-le.", { name: onSiteOnly[0].item.name })}</p>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={submitting || !cart.count || !restaurant.availability.open || onSiteOnly.length > 0 || checking}
          onClick={onSubmit}
          className="mt-2 w-full rounded-2xl bg-emerald-700 py-5 text-xl font-bold text-white disabled:bg-stone-300"
        >
          {submitting ? t("Envoi…") : t("Valider · je paie au comptoir")}
        </button>
      </footer>

      {scan && (
        <PromoScanner
          onCode={(c) => {
            setScan(false);
            void apply(c);
          }}
          onType={() => setScan(false)}
          onClose={() => setScan(false)}
        />
      )}
    </div>
  );
}
