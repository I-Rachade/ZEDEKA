"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { field } from "@/components/ContactFields";
import TermsConsent from "@/components/legal/TermsConsent";
import { Icon } from "@/components/panel/icons";
import { createKioskOrder, fcfa, type KioskMode, type Restaurant } from "@/lib/api";
import { clearCart } from "@/lib/cart";
import { useHydrated } from "@/lib/device";
import { useT } from "@/lib/i18n/client";
import { newClientKey } from "@/lib/outbox";
import { hasPrinterFor, printRole } from "@/lib/printing/printers";
import { kioskTicket } from "@/lib/printing/tickets";
import { describe, unitPrice, useRestaurantCart } from "@/app/r/[slug]/useRestaurantCart";

// Temps d'affichage du numéro d'appel avant que la borne revienne seule à la carte pour le client suivant.
export const KIOSK_RESET_SECONDS = 30;

// Caisse de la borne : sur place ou à emporter, prénom facultatif, et la commande part en cuisine. Le client paie au
// comptoir et garde son numéro d'appel. Rien n'est retenu sur la tablette (ni nom, ni numéro, ni historique).
export default function KioskCheckout({ restaurant, token }: { restaurant: Restaurant; token: string }) {
  const cart = useRestaurantCart(restaurant);
  const hydrated = useHydrated();
  const router = useRouter();
  const t = useT();
  const [mode, setMode] = useState<KioskMode | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ number: number | null; total: number } | null>(null);
  const [left, setLeft] = useState(KIOSK_RESET_SECONDS);
  // Clé anti-doublon de l'envoi en cours : un double appui ne crée pas deux commandes. Nouvelle clé après chaque
  // commande réussie ; l'écran suivant (retour à la carte) repart avec une clé neuve.
  const submission = useRef<string | null>(null);
  const menu = `/borne/${token}`;

  // Numéro affiché : compte à rebours, puis retour à la carte pour le client suivant.
  useEffect(() => {
    if (!created) return;
    if (left <= 0) {
      router.replace(menu);
      return;
    }
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [created, left, menu, router]);

  if (created)
    return (
      <div className="mx-auto max-w-lg space-y-5 rounded-[16px] bg-surface p-8 text-center">
        <p className="text-lg font-semibold text-emerald-800">{t("Commande envoyée en cuisine")}</p>
        <div>
          <p className="text-sm uppercase tracking-wide text-stone-500">{t("Votre numéro")}</p>
          <p className="text-[96px] font-black leading-none text-emerald-700 tabular-nums">{created.number ?? "—"}</p>
        </div>
        <p className="text-lg text-stone-800">
          {t("Payez {total} au comptoir.", { total: fcfa(created.total) })} {t("On appelle votre numéro quand c'est prêt.")}
        </p>
        <Link href={menu} replace className="block rounded-2xl bg-emerald-600 px-4 py-5 text-xl font-semibold text-white">
          {t("Terminer ({n} s)", { n: left })}
        </Link>
      </div>
    );

  if (!hydrated) return <p className="text-stone-500">{t("Chargement…")}</p>;

  if (cart.count === 0)
    return (
      <div className="mx-auto max-w-lg space-y-4 text-center">
        <p className="rounded-[12px] bg-surface p-6 text-lg">{t("Votre panier est vide. Choisissez des plats sur la carte.")}</p>
        <Link href={menu} className="inline-block rounded-2xl bg-emerald-600 px-6 py-4 text-lg font-semibold text-white">
          {t("Voir la carte")}
        </Link>
      </div>
    );

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode) {
      setError(t("Choisissez : sur place ou à emporter."));
      return;
    }
    setSubmitting(true);
    setError(null);
    submission.current ??= newClientKey();
    try {
      const order = await createKioskOrder({
        acceptTerms: true,
        clientKey: submission.current,
        kioskToken: token,
        kioskMode: mode,
        restaurantSlug: restaurant.slug,
        customerName: name.trim(),
        note: note.trim() || undefined,
        paymentMethod: "CASH",
        items: cart.lines.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity, variantId: l.variantId, addonIds: l.addonIds, choices: l.choices, note: l.note, units: l.units })),
      });
      // Ticket du client sur l'imprimante de la borne, s'il y en a une (le numéro reste aussi à l'écran).
      if (hasPrinterFor("recu")) {
        const ticket = {
          restaurantName: restaurant.name,
          number: order.kioskNumber ?? null,
          mode,
          lines: cart.lines.map((l) => ({ label: describe(l), quantity: l.quantity, amount: unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity })),
          total: order.total,
          at: new Date(),
        };
        printRole("recu", (p) => kioskTicket(ticket, p.width)).catch(() => {});
      }
      clearCart();
      submission.current = null;
      setLeft(KIOSK_RESET_SECONDS);
      setCreated({ number: order.kioskNumber ?? null, total: order.total });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const choice = (value: KioskMode, label: string, hint: string) => (
    <button
      type="button"
      onClick={() => setMode(value)}
      aria-pressed={mode === value}
      className={`flex-1 rounded-2xl px-4 py-5 text-left ${mode === value ? "bg-emerald-600 text-white" : "bg-stone-100 text-stone-800"}`}
    >
      <span className="block text-xl font-bold">{label}</span>
      <span className={`text-sm ${mode === value ? "text-emerald-50" : "text-stone-500"}`}>{hint}</span>
    </button>
  );

  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-5 pb-32">
      <Link href={menu} className="-ml-2 inline-flex items-center text-lg text-emerald-600 active:opacity-50">
        <Icon name="back" className="h-7 w-7" />
        {t("Retour à la carte")}
      </Link>

      <section className="space-y-3 rounded-[12px] bg-surface p-5">
        <h2 className="text-xl font-semibold">{t("Vous mangez…")}</h2>
        <div className="flex gap-3">
          {choice("SUR_PLACE", t("Sur place"), t("Dans le restaurant"))}
          {choice("A_EMPORTER", t("À emporter"), t("Je repars avec"))}
        </div>
      </section>

      <section className="space-y-2 rounded-[12px] bg-surface p-5">
        <h2 className="text-xl font-semibold">{t("Votre commande")}</h2>
        <ul className="divide-y divide-stone-100 text-base">
          {cart.lines.map((l) => (
            <li key={l.key} className="flex justify-between gap-2 py-2">
              <span>
                {l.quantity} × {describe(l)}
              </span>
              <span className="shrink-0 font-medium">{fcfa(unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity)}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-stone-100 pt-2 text-xl font-bold">
          <span>{t("Total à payer au comptoir")}</span>
          <span>{fcfa(cart.subtotal)}</span>
        </div>
      </section>

      <section className="space-y-3 rounded-[12px] bg-surface p-5">
        <label className="block">
          <span className="mb-1 block font-medium">
            {t("Votre prénom")} <span className="font-normal text-stone-500">({t("facultatif")})</span>
          </span>
          <input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block font-medium">
            {t("Remarque pour la cuisine")} <span className="font-normal text-stone-500">({t("facultatif")})</span>
          </span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} placeholder={t("Ex. sans piment")} className={field} />
        </label>
      </section>

      <TermsConsent checked={accepted} onChange={setAccepted} />

      {!restaurant.availability.open && (
        <p className="rounded-xl bg-amber-50 p-3 text-amber-900">
          <strong>{t("Fermé pour le moment.")}</strong> {restaurant.availability.reason}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 bg-surface/95 p-4 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur">
        <button
          disabled={submitting || !restaurant.availability.open}
          className="mx-auto block w-full max-w-2xl rounded-2xl bg-emerald-600 px-4 py-5 text-xl font-semibold text-white disabled:bg-stone-300"
        >
          {submitting ? t("Envoi…") : t("Commander · {total}", { total: fcfa(cart.subtotal) })}
        </button>
      </div>
    </form>
  );
}
