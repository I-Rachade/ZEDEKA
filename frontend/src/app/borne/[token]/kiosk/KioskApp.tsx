"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createKioskOrder, fcfa, pingKioskDevice, registerKioskDevice, type KioskDevice, type KioskMode, type Restaurant } from "@/lib/api";
import { clearCart } from "@/lib/cart";
import { useHydrated } from "@/lib/device";
import { LanguageSwitch, useT } from "@/lib/i18n/client";
import { thumbOf } from "@/lib/media";
import { newClientKey } from "@/lib/outbox";
import { dishArt } from "@/lib/pattern";
import { canPrintDirect, hasPrinterFor, printRole } from "@/lib/printing/printers";
import { kioskTicket, type KioskTicket } from "@/lib/printing/tickets";
import { describe, unitPrice, useRestaurantCart } from "@/app/r/[slug]/useRestaurantCart";
import KioskMenu from "./KioskMenu";
import KioskRecap, { type AppliedPromo } from "./KioskRecap";

// Borne de commande en libre-service (écrans validés le 30 décembre 2026) : accueil, sur place ou à emporter, carte,
// fiche du plat, suggestions, menu à composer, récapitulatif avec code promo tapé ou scanné, numéro d'appel et bon
// imprimé. Plusieurs tablettes peuvent ouvrir le même lien : chacune a un nom (« Borne 2 · Entrée ») gardé sur la
// tablette, imprimé sur le bon et visible dans l'espace restaurant. Rien du client n'est gardé sur la tablette.

type Screen = "attract" | "mode" | "menu" | "recap" | "done";
// Sans geste pendant ce temps, la borne demande « Vous êtes toujours là ? », puis repart à zéro après le compte à rebours.
export const KIOSK_IDLE_SECONDS = 60;
export const KIOSK_IDLE_COUNTDOWN = 15;
// Numéro affiché avant le retour à l'accueil pour le client suivant.
export const KIOSK_DONE_SECONDS = 20;
const DEVICE_KEY = "zedeka.borne.appareil";
const PING_MS = 2 * 60_000;

type SavedDevice = KioskDevice & { slug: string };
function readDevice(slug: string): SavedDevice | null {
  try {
    const d = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "null") as SavedDevice | null;
    return d && d.slug === slug && d.id ? d : null;
  } catch {
    return null;
  }
}
function saveDevice(d: SavedDevice | null) {
  try {
    if (d) localStorage.setItem(DEVICE_KEY, JSON.stringify(d));
    else localStorage.removeItem(DEVICE_KEY);
  } catch {}
}

export default function KioskApp({ restaurant, token, payFirst = false }: { restaurant: Restaurant; token: string; payFirst?: boolean }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const cart = useRestaurantCart(restaurant);
  const [device, setDevice] = useState<SavedDevice | null | undefined>(undefined);
  const [screen, setScreen] = useState<Screen>("attract");
  const [mode, setMode] = useState<KioskMode>("SUR_PLACE");
  const [low, setLow] = useState(false);
  const [promo, setPromo] = useState<AppliedPromo | null>(null);
  const [firstName, setFirstName] = useState("");
  const [created, setCreated] = useState<{ number: number | null; total: number } | null>(null);
  // Bon du client : en cours, sorti, refusé par l'imprimante (message), ou pas d'imprimante sur cette borne.
  const [print, setPrint] = useState<PrintState>("none");
  const ticketRef = useRef<KioskTicket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idle, setIdle] = useState<number | null>(null);
  const submission = useRef<string | null>(null);
  const lastTouch = useRef(Date.now());

  // Nom de la tablette : lu au lancement, puis signe de vie toutes les 2 min (nom changé dans l'espace restaurant,
  // ou borne retirée : la tablette redemande son nom).
  useEffect(() => setDevice(readDevice(restaurant.slug)), [restaurant.slug]);
  const deviceId = device?.id;
  useEffect(() => {
    if (!deviceId) return;
    const beat = () =>
      pingKioskDevice(token, deviceId).then(
        (d) => {
          const next = d ? { ...d, slug: restaurant.slug } : null;
          saveDevice(next);
          setDevice(next);
        },
        () => {}, // hors ligne : on garde le nom connu
      );
    beat();
    const id = setInterval(beat, PING_MS);
    return () => clearInterval(id);
  }, [deviceId, token, restaurant.slug]);

  // Retour à l'accueil pour le client suivant : panier vidé, promo et prénom oubliés, carte rechargée (stocks).
  const reset = useCallback(() => {
    clearCart();
    setPromo(null);
    setFirstName("");
    setError(null);
    setCreated(null);
    setIdle(null);
    setMode("SUR_PLACE");
    setScreen("attract");
    submission.current = null;
    router.refresh();
  }, [router]);

  // Client parti : après KIOSK_IDLE_SECONDS sans geste au milieu d'une commande, on demande s'il est toujours là.
  useEffect(() => {
    const touch = () => {
      lastTouch.current = Date.now();
    };
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
    };
  }, []);
  const ordering = screen === "mode" || screen === "menu" || screen === "recap";
  useEffect(() => {
    if (!ordering || idle !== null || submitting) return;
    const id = setInterval(() => {
      if (Date.now() - lastTouch.current > KIOSK_IDLE_SECONDS * 1000) setIdle(KIOSK_IDLE_COUNTDOWN);
    }, 1000);
    return () => clearInterval(id);
  }, [ordering, idle, submitting]);
  useEffect(() => {
    if (idle === null || idle < 0) return;
    if (idle === 0) return reset();
    const id = setTimeout(() => setIdle((s) => (s === null ? null : s - 1)), 1000);
    return () => clearTimeout(id);
  }, [idle, reset]);

  // Numéro affiché : compte à rebours, puis accueil.
  const [left, setLeft] = useState(KIOSK_DONE_SECONDS);
  useEffect(() => {
    if (screen !== "done") return;
    if (left <= 0) return reset();
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [screen, left, reset]);

  function printTicket() {
    const ticket = ticketRef.current;
    if (!ticket || !hasPrinterFor("recu")) return setPrint("none");
    setPrint("printing");
    printRole("recu", (p) => kioskTicket(ticket, p.width)).then(
      () => setPrint("done"),
      (e) => setPrint({ error: (e as Error).message }),
    );
  }

  async function submit() {
    setSubmitting(true);
    setError(null);
    submission.current ??= newClientKey();
    try {
      const order = await createKioskOrder({
        acceptTerms: true,
        clientKey: submission.current,
        kioskToken: token,
        kioskMode: mode,
        kioskDeviceId: device?.id,
        restaurantSlug: restaurant.slug,
        customerName: firstName.trim(),
        paymentMethod: "CASH",
        promoCode: promo?.code,
        items: cart.lines.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity, variantId: l.variantId, addonIds: l.addonIds, choices: l.choices, note: l.note, units: l.units })),
      });
      // Le bon du client, imprimé à la fin sur l'imprimante de la borne (le numéro reste aussi à l'écran).
      const discount = order.discount ?? 0;
      ticketRef.current = {
        restaurantName: restaurant.name,
        number: order.kioskNumber ?? null,
        mode,
        lines: cart.lines.map((l) => ({ label: describe(l), quantity: l.quantity, amount: unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity })),
        total: order.total,
        at: new Date(),
        device: order.kioskDeviceName ?? device?.name ?? null,
        promo: promo && discount > 0 ? { code: promo.code, discount } : null,
        code: order.code,
        payFirst: order.payBeforeKitchen ?? payFirst,
      };
      printTicket();
      clearCart();
      submission.current = null;
      setLeft(KIOSK_DONE_SECONDS);
      setCreated({ number: order.kioskNumber ?? null, total: order.total });
      setScreen("done");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (!hydrated || device === undefined) return <div className="fixed inset-0 bg-[#F4F7F4]" />;
  if (!device)
    return (
      <NameDevice
        restaurantName={restaurant.name}
        onSave={async (name) => {
          const d = await registerKioskDevice(token, name);
          const saved = { ...d, slug: restaurant.slug };
          saveDevice(saved);
          setDevice(saved);
        }}
      />
    );

  const frame = low ? "fixed inset-x-0 bottom-0 h-[64dvh] overflow-hidden rounded-t-3xl shadow-[0_-8px_30px_rgb(0_0_0/0.25)]" : "fixed inset-0 overflow-hidden";
  return (
    <>
      {low && (
        <div className="fixed inset-x-0 top-0 grid h-[36dvh] place-items-center bg-stone-800 p-6 text-center text-white">
          <div>
            <p className="text-lg font-semibold">{t("Écran plus bas activé")}</p>
            <button type="button" onClick={() => setLow(false)} className="mt-3 rounded-full bg-white px-5 py-2 font-semibold text-stone-900">
              {t("Remettre en plein écran")}
            </button>
          </div>
        </div>
      )}
      <div className={`${frame} z-10 bg-[#F4F7F4] text-stone-900`}>
        {screen === "attract" && <Attract restaurant={restaurant} low={low} onLow={() => setLow((v) => !v)} onStart={() => (clearCart(), setScreen("mode"))} />}
        {screen === "mode" && <ModeChoice onPick={(m) => (setMode(m), setScreen("menu"))} onBack={reset} />}
        {screen === "menu" && (
          <KioskMenu
            restaurant={restaurant}
            cart={cart}
            mode={mode}
            low={low}
            onLow={() => setLow((v) => !v)}
            onCancel={() => (cart.count ? setIdle(-1) : reset())}
            onNext={() => setScreen("recap")}
          />
        )}
        {screen === "recap" && (
          <KioskRecap
            restaurant={restaurant}
            cart={cart}
            mode={mode}
            onMode={setMode}
            promo={promo}
            onPromo={setPromo}
            firstName={firstName}
            onFirstName={setFirstName}
            submitting={submitting}
            error={error}
            onBack={() => setScreen("menu")}
            onSubmit={submit}
          />
        )}
        {screen === "done" && created && <Done created={created} payFirst={payFirst} print={print} onRetry={printTicket} left={left} onFinish={reset} />}
        {idle !== null && (
          <StillThere
            left={idle < 0 ? null : idle}
            onContinue={() => {
              lastTouch.current = Date.now();
              setIdle(null);
            }}
            onRestart={reset}
          />
        )}
      </div>
    </>
  );
}

// Premier lancement de la tablette : son nom (imprimé sur chaque bon, visible dans l'espace restaurant).
function NameDevice({ restaurantName, onSave }: { restaurantName: string; onSave: (name: string) => Promise<void> }) {
  const t = useT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presets = [t("Entrée"), t("Comptoir"), t("Terrasse"), t("Étage"), t("Drive")];
  return (
    <main className="fixed inset-0 overflow-y-auto bg-[#F4F7F4]">
      <form
        className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-5 p-8"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onSave(name);
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">{t("Borne reliée à « {name} »", { name: restaurantName })}</p>
        <h1 className="text-4xl font-extrabold">{t("Comment s'appelle cette borne ?")}</h1>
        <p className="text-stone-600">{t("Le nom est imprimé sur chaque bon et visible dans l'espace restaurant. On peut le changer plus tard.")}</p>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder={t("Ex. Entrée (vide : Borne 1, Borne 2…)")}
          className="w-full rounded-2xl border-2 border-emerald-600 bg-white px-5 py-4 text-2xl font-semibold outline-none"
        />
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <button key={p} type="button" onClick={() => setName(p)} className={`rounded-full border px-5 py-2.5 font-semibold ${name === p ? "border-emerald-600 bg-emerald-600 text-white" : "border-stone-300 bg-white"}`}>
              {p}
            </button>
          ))}
        </div>
        {error && <p className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
        <button disabled={busy} className="rounded-2xl bg-emerald-700 py-5 text-xl font-bold text-white disabled:opacity-60">
          {busy ? t("Envoi…") : t("Enregistrer et ouvrir la borne")}
        </button>
      </form>
    </main>
  );
}

// Écran d'attraction : photos des plats, bandeau de la promotion du restaurant, « Touchez pour commander ». Un appui
// long (3 s) dans le coin en haut à gauche ouvre le réglage de l'imprimante, pour l'équipe.
function Attract({ restaurant, low, onLow, onStart }: { restaurant: Restaurant; low: boolean; onLow: () => void; onStart: () => void }) {
  const t = useT();
  const open = restaurant.availability.open;
  const photos = restaurant.menuItems.filter((m) => m.imageUrl).slice(0, 6);
  const tiles = photos.length >= 3 ? photos.map((m) => thumbOf(m.imageUrl!)) : restaurant.menuItems.slice(0, 6).map((m) => dishArt(m.name, m.category));
  const promo = restaurant.promo && !restaurant.promo.maxUsesReached ? restaurant.promo : null;
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  return (
    <div className="relative h-full w-full overflow-hidden bg-stone-900 text-white" onClick={open ? onStart : undefined}>
      <div aria-hidden className="absolute inset-0 grid grid-cols-2 grid-rows-3 gap-1 opacity-70 sm:grid-cols-3 sm:grid-rows-2">
        {tiles.map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- photos des plats du restaurant, décoratives
          <img key={i} src={src} alt="" className="kiosk-drift h-full w-full object-cover" style={{ animationDelay: `${i * -3}s` }} />
        ))}
      </div>
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/20 to-black/85" />
      <span
        aria-hidden
        className="absolute left-0 top-0 z-20 h-20 w-20"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={() => (hold.current = setTimeout(() => location.assign("/borne/imprimante"), 3000))}
        onPointerUp={() => clearTimeout(hold.current)}
        onPointerLeave={() => clearTimeout(hold.current)}
      />
      {promo && (
        <div className="absolute inset-x-6 top-6 z-10 flex items-center gap-4 rounded-2xl bg-amber-300 px-5 py-4 text-stone-900 shadow-lg">
          <span className="text-3xl">🎁</span>
          <div>
            <p className="text-lg font-bold">{promo.title || promo.label}</p>
            <p className="text-sm">{t("Code {code} : scannez-le ou tapez-le au moment de payer.", { code: promo.code })}</p>
          </div>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-5 px-8 pb-8 text-center">
        <h1 className="text-5xl font-extrabold leading-tight drop-shadow-lg">
          {t("Faim ?")}
          <br />
          {t("Commandez ici")}
        </h1>
        <p className="text-xl text-white/85">{open ? t("Vous choisissez, vous payez au comptoir") : restaurant.availability.reason || t("Fermé pour le moment.")}</p>
        {open && (
          <button type="button" className="kiosk-pulse w-full max-w-xl rounded-3xl bg-emerald-600 px-6 py-6 text-3xl font-bold shadow-[0_0_0_6px_rgb(16_185_129/0.35)]">
            👆 {t("Touchez pour commander")}
          </button>
        )}
        <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
          <LanguageSwitch dark />
          <button type="button" onClick={onLow} aria-pressed={low} className="rounded-full border border-white/30 bg-white/10 px-4 py-1.5 text-sm font-semibold">
            ♿ {t("Écran plus bas")}
          </button>
        </div>
      </div>
    </div>
  );
}

function ModeChoice({ onPick, onBack }: { onPick: (m: KioskMode) => void; onBack: () => void }) {
  const t = useT();
  const card = (m: KioskMode, icon: string, label: string, hint: string) => (
    <button type="button" onClick={() => onPick(m)} className="flex flex-1 flex-col items-center gap-4 rounded-3xl bg-white px-6 py-12 shadow-[0_4px_20px_rgb(0_0_0/0.06)] ring-1 ring-stone-200 active:scale-[0.98]">
      <span className="text-8xl">{icon}</span>
      <span className="text-3xl font-bold">{label}</span>
      <span className="text-stone-500">{hint}</span>
    </button>
  );
  return (
    <div className="flex h-full flex-col items-center justify-center gap-10 overflow-y-auto p-8">
      <div className="text-center">
        <h1 className="text-4xl font-extrabold">{t("Où mangez-vous ?")}</h1>
        <p className="mt-2 text-stone-500">{t("Vous pourrez changer au récapitulatif")}</p>
      </div>
      <div className="flex w-full max-w-3xl gap-6">
        {card("SUR_PLACE", "🍽️", t("Sur place"), t("Je mange ici"))}
        {card("A_EMPORTER", "🥡", t("À emporter"), t("Je repars avec"))}
      </div>
      <button type="button" onClick={onBack} className="text-lg text-stone-500">
        ← {t("Retour à l'accueil")}
      </button>
    </div>
  );
}

type PrintState = "none" | "printing" | "done" | { error: string };

function Done({ created, payFirst, print, onRetry, left, onFinish }: { created: { number: number | null; total: number }; payFirst: boolean; print: PrintState; onRetry: () => void; left: number; onFinish: () => void }) {
  const t = useT();
  const failed = typeof print === "object";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 overflow-y-auto p-8 text-center">
      <span className="text-7xl">🎉</span>
      <h1 className="text-3xl font-extrabold">{payFirst ? t("Merci ! Payez au comptoir pour lancer la préparation") : t("Merci ! Commande envoyée en cuisine")}</h1>
      <div className="rounded-3xl bg-white px-16 py-8 shadow-[0_6px_30px_rgb(0_0_0/0.08)]">
        <p className="text-sm font-semibold uppercase tracking-widest text-stone-500">{t("Votre numéro")}</p>
        <p className="text-[140px] font-black leading-none tabular-nums text-emerald-700">{created.number ?? "—"}</p>
      </div>
      <p className={`rounded-xl px-5 py-3 font-mono text-sm ${print === "printing" || print === "done" ? "bg-white text-stone-700 shadow" : "bg-amber-50 text-amber-900"}`}>
        {print === "printing" || print === "done" ? t("🧾 Votre bon s'imprime… Prenez-le et payez au comptoir.") : t("Retenez ce numéro et donnez-le au comptoir.")}
      </p>
      {/* Pour l'équipe : pourquoi le bon n'est pas sorti. */}
      {failed && (
        <div className="max-w-lg rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
          <p>{t("Le bon n'a pas pu être imprimé : {reason}", { reason: print.error })}</p>
          <button type="button" onClick={onRetry} className="mt-2 rounded-full bg-red-700 px-4 py-1.5 font-semibold text-white">
            {t("Réessayer l'impression")}
          </button>
        </div>
      )}
      {print === "none" && (
        <p className="max-w-lg text-xs text-stone-400">
          {canPrintDirect()
            ? t("Aucune imprimante de bons réglée sur cette borne. Équipe : appui long de 3 s en haut à gauche de l'accueil pour la régler.")
            : t("Impression impossible ici : ouvrez la borne dans l'appli Zedeka Borne (Android, version 2.3.0 ou plus).")}
        </p>
      )}
      <p className="text-xl">
        {t("À payer au comptoir :")} <strong>{fcfa(created.total)}</strong>
        <br />
        {payFirst ? t("Payez d'abord au comptoir : la préparation commence après paiement.") : t("On appelle votre numéro quand c'est prêt.")}
      </p>
      <button type="button" onClick={onFinish} className="w-full max-w-lg rounded-2xl bg-emerald-700 py-5 text-xl font-bold text-white">
        {t("Terminer ({n} s)", { n: left })}
      </button>
    </div>
  );
}

// « Vous êtes toujours là ? » : sans réponse, la commande s'efface (left null : appui sur « Annuler », sans minuterie).
function StillThere({ left, onContinue, onRestart }: { left: number | null; onContinue: () => void; onRestart: () => void }) {
  const t = useT();
  return (
    <div role="alertdialog" aria-modal="true" className="absolute inset-0 z-50 grid place-items-center bg-black/55 p-6">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center">
        <span className="text-6xl">{left === null ? "🗑️" : "⏳"}</span>
        <h2 className="mt-3 text-2xl font-bold">{left === null ? t("Effacer la commande ?") : t("Vous êtes toujours là ?")}</h2>
        <p className="mt-2 text-stone-600">{left === null ? t("Le panier sera vidé.") : t("Sans réponse, la commande s'efface dans {n} s pour le client suivant.", { n: left })}</p>
        <button type="button" onClick={onContinue} className="mt-6 w-full rounded-2xl bg-emerald-700 py-4 text-lg font-bold text-white">
          {left === null ? t("Non, je continue") : t("Oui, je continue")}
        </button>
        <button type="button" onClick={onRestart} className="mt-3 w-full rounded-2xl border border-stone-300 py-3.5 font-semibold">
          {left === null ? t("Oui, tout effacer") : t("Recommencer")}
        </button>
      </div>
    </div>
  );
}
