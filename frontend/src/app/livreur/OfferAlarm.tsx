"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useRinging } from "@/components/panel/partner";
import { fcfa } from "@/lib/api";
import { LogoMark } from "@/components/Logo";
import { km } from "@/lib/customer";
import { driverFetch, REJECT_REASONS, type Offer } from "@/lib/driver";
import SwipeButton from "./SwipeButton";
import { useI18n } from "@/lib/i18n/client";
import { useSecondsLeft } from "@/lib/useSecondsLeft";

// Course proposée par la répartition : plein écran, sonnerie, 60 secondes pour accepter ou refuser (3 min pour la
// réservation d'un retrait programmé : le livreur reste libre jusqu'à l'heure).
// Le gain est le chiffre le plus grand ; le temps restant tourne en anneau ; on glisse pour accepter (pas d'acceptation dans la poche).
// onAccept : prévenu dès le geste (false si l'envoi échoue), pour que la course acceptée ne soit pas annoncée comme attribuée d'office.
export default function OfferAlarm({ offer, serverTime, onAccept, onDone }: { offer: Offer; serverTime: string; onAccept: (orderId: string, accepted: boolean) => void; onDone: () => Promise<void> }) {
  const router = useRouter();
  const [offset] = useState(() => new Date(serverTime).getTime() - Date.now()); // horloge du téléphone parfois fausse
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const soundBlocked = useRinging(!rejecting);
  const { t, locale } = useI18n();

  const left = useSecondsLeft(offer.expiresAt, offset);
  const [total] = useState(() => Math.max(left, 1));
  const o = offer.order;
  // Vue réduite tant que la course n'est pas acceptée : lieu du retrait, zone de livraison, distances calculées par le serveur.
  const pickup = o.pickup.area ? `${o.pickup.name} · ${o.pickup.area}` : o.pickup.name;
  const earning = o.driverEarning || o.fee;
  const trip = o.distanceKm;
  const at = o.pickupAt ? new Date(o.pickupAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : null;
  const R = 25;
  const ring = 2 * Math.PI * R;

  async function answer(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    // Réservation : la course ne démarre qu'à son heure, l'annonce sera alors utile.
    const mine = path === "accept" && !offer.slot;
    if (mine) onAccept(o.id, true);
    try {
      const r = await driverFetch<{ orderId?: string }>(`/assignments/${offer.id}/${path}`, { method: "POST", body });
      await onDone();
      // Réservation : la course attend son heure dans « Mes retraits programmés », pas d'écran de course tout de suite.
      if (r.orderId && !offer.slot) router.push(`/livreur/course/${r.orderId}`);
    } catch (e) {
      setError((e as Error).message);
      if (mine) onAccept(o.id, false);
      await onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="alertdialog" aria-label={t("Nouvelle course {code}", { code: o.code })} className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-[#062a1a] p-5 text-white">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-sm text-[#d3eede]">
          <LogoMark className="h-6 w-6" />
          {o.type === "FOOD" ? t("Repas") : t("Colis")} · {o.code}
        </p>
        <span aria-label={t("{n} secondes restantes", { n: left })} className="relative grid h-16 w-16 place-items-center">
          <svg viewBox="0 0 58 58" className="absolute inset-0 h-16 w-16 -rotate-90" aria-hidden="true">
            <circle cx="29" cy="29" r={R} fill="none" strokeWidth="5" className="stroke-white/15" />
            <circle
              cx="29"
              cy="29"
              r={R}
              fill="none"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={ring}
              strokeDashoffset={ring * (1 - left / total)}
              className={`transition-[stroke-dashoffset] duration-500 ease-linear ${left <= 15 ? "stroke-coral" : "stroke-sun"}`}
            />
          </svg>
          <span className="font-display text-xl font-extrabold">{left}</span>
        </span>
      </div>
      <p className="mt-2 text-3xl font-bold">{offer.slot && at ? t("Retrait programmé à {time}", { time: at }) : t("Nouvelle course")}</p>
      {offer.favorite && (
        <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold">♥ {t("Vous êtes son livreur favori")}</p>
      )}
      {offer.slot ? (
        <p className="mt-2 rounded-xl bg-sun/20 px-3 py-2 text-sm">{t("Réservez-le maintenant : vous restez libre pour d'autres courses jusqu'à l'heure. Rappel 45 min avant, à confirmer.")}</p>
      ) : (
        at && <p className="mt-2 rounded-xl bg-sun/20 px-3 py-2 text-sm">{t("Retrait programmé à {time}", { time: at })}</p>
      )}
      <p className="mt-3 flex items-baseline gap-2">
        <span className="font-display text-5xl font-extrabold tracking-tight text-sun">{earning.toLocaleString(locale)}</span>
        <span className="text-[#d3eede]">{t("FCFA pour vous")}</span>
      </p>

      <ol className="mt-5 space-y-4 rounded-2xl bg-white/10 p-4">
        <li className="flex gap-3">
          <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full bg-sun" />
          <div>
            <p className="text-xs uppercase tracking-wide text-[#d3eede]">
              {t("Ramassage")}
              {o.pickupKm !== null && <> · {t("à {km} de vous", { km: km(o.pickupKm) })}</>}
            </p>
            <p className="font-semibold">{pickup}</p>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full bg-surface" />
          <div>
            <p className="text-xs uppercase tracking-wide text-[#d3eede]">{t("Livraison")}</p>
            <p className="font-semibold">{o.zone.name.split(" (")[0]}</p>
            <p className="text-sm text-[#d3eede]">
              {o.itemCount > 0 && <>{t("{n} article(s)", { n: o.itemCount })} · </>}
              {t("Adresse exacte et numéro du client après acceptation")}
            </p>
          </div>
        </li>
      </ol>
      <dl className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white/10 p-3">
          <dt className="text-xs text-[#d3eede]">{t("Distance de livraison")}</dt>
          <dd className="font-display text-lg font-extrabold">{trip !== null ? km(trip) : t("à confirmer")}</dd>
        </div>
        <div className={`rounded-2xl p-3 ${o.cashDue ? "bg-sun/20" : "bg-white/10"}`}>
          <dt className="text-xs text-[#d3eede]">{t("À encaisser")}</dt>
          <dd className="font-display text-lg font-extrabold">{o.cashDue ? fcfa(o.cashDue) : t("Déjà payé")}</dd>
        </div>
      </dl>

      {soundBlocked && !rejecting && <p className="mt-4 rounded-lg bg-white/15 px-3 py-2 text-center text-sm">{t("Touchez l'écran une fois pour activer la sonnerie.")}</p>}
      {error && <p className="mt-4 rounded-lg bg-red-600 px-3 py-2 text-sm">{error}</p>}

      <div className="mt-auto space-y-3 pt-6">
        {!rejecting ? (
          <>
            <SwipeButton tone="sun" label={offer.slot ? "Glisser pour réserver" : "Glisser pour accepter"} disabled={busy || left === 0} onConfirm={() => answer("accept")} />
            <button disabled={busy} onClick={() => setRejecting(true)} className="w-full rounded-2xl px-6 py-3 font-semibold text-[#d3eede]">
              {t("Refuser")}
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              answer("reject", { reason });
            }}
            className="space-y-3 rounded-2xl bg-surface p-4 text-stone-900"
          >
            <p className="font-semibold">{t("Pourquoi refuser ?")}</p>
            <div className="flex flex-wrap gap-2">
              {REJECT_REASONS.map((r) => (
                <button
                  type="button"
                  key={r}
                  onClick={() => setReason(t(r))}
                  aria-pressed={reason === t(r)}
                  className={`rounded-full border px-3 py-2 text-sm ${reason === t(r) ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-stone-300"}`}
                >
                  {t(r)}
                </button>
              ))}
            </div>
            <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={200} placeholder={t("Ou écrivez la raison")} aria-label={t("Raison du refus")} className="w-full rounded-xl border border-stone-300 px-3 py-3" />
            <div className="flex gap-2">
              <button type="button" onClick={() => setRejecting(false)} className="flex-1 rounded-xl border border-stone-300 px-4 py-3">
                {t("Retour")}
              </button>
              <button disabled={busy || reason.trim().length < 3} className="flex-1 rounded-xl bg-red-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
                {t("Refuser la course")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
