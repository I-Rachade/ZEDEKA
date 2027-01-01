"use client";

import { useEffect, useRef, useState } from "react";
import { kioskScreen, type KioskScreen } from "@/lib/api";
import { useT } from "@/lib/i18n/client";

const REFRESH_MS = 5000;
const FRESH_MS = 60_000; // un numéro qui vient de passer « prête » clignote une minute

// Écran client : trois colonnes de numéros d'appel, rafraîchies toutes les 5 secondes.
// « À payer » n'apparaît que si le restaurant fait payer avant la cuisine (ou s'il reste des commandes dans ce cas).
export default function CustomerScreen({ token, name, payFirst }: { token: string; name: string; payFirst: boolean }) {
  const t = useT();
  const [data, setData] = useState<KioskScreen | null>(null);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const readySince = useRef(new Map<number, number>());

  useEffect(() => {
    let alive = true;
    const load = () =>
      kioskScreen(token).then(
        (d) => {
          if (!alive) return;
          const seen = readySince.current;
          for (const n of d.ready) if (!seen.has(n)) seen.set(n, Date.now());
          for (const n of [...seen.keys()]) if (!d.ready.includes(n)) seen.delete(n);
          setData(d);
          setOffline(false);
        },
        () => alive && setOffline(true),
      );
    load();
    const id = setInterval(load, REFRESH_MS);
    const clock = setInterval(() => setNow(new Date()), 1000);
    return () => {
      alive = false;
      clearInterval(id);
      clearInterval(clock);
    };
  }, [token]);

  const showPay = payFirst || (data?.toPay.length ?? 0) > 0;
  // Plus récents en premier dans « Prête » : le client cherche son numéro tout en haut.
  const ready = [...(data?.ready ?? [])].sort((a, b) => (readySince.current.get(b) ?? 0) - (readySince.current.get(a) ?? 0));
  const fresh = (n: number) => Date.now() - (readySince.current.get(n) ?? 0) < FRESH_MS;

  return (
    <div className="flex h-dvh flex-col bg-[#10231a] text-white">
      <header className="flex items-center justify-between gap-4 px-8 py-5">
        <h1 className="truncate text-3xl font-bold">{name}</h1>
        <div className="flex items-center gap-4 text-xl text-white/70">
          {offline && <span className="rounded-full bg-red-600 px-3 py-1 text-base font-semibold text-white">{t("Connexion perdue")}</span>}
          <span className="tabular-nums">{now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" })}</span>
        </div>
      </header>
      <div className={`grid min-h-0 flex-1 gap-4 px-6 pb-6 ${showPay ? "grid-cols-[1fr_1fr_1.3fr]" : "grid-cols-[1fr_1.3fr]"}`}>
        {showPay && (
          <Column title={t("À payer au comptoir")} hint={t("Payez pour lancer la préparation")} tone="pay">
            {data?.toPay.map((n) => <Num key={n} n={n} tone="pay" />)}
          </Column>
        )}
        <Column title={t("En préparation")} hint={t("Votre commande est en cuisine")} tone="prep">
          {data?.preparing.map((n) => <Num key={n} n={n} tone="prep" />)}
        </Column>
        <Column title={t("Prête")} hint={t("Venez la chercher au comptoir")} tone="ready">
          {ready.map((n) => <Num key={n} n={n} tone="ready" fresh={fresh(n)} />)}
        </Column>
      </div>
    </div>
  );
}

const TONES = {
  pay: { box: "bg-white/5 ring-1 ring-amber-300/40", head: "text-amber-300", num: "bg-amber-300/15 text-amber-100" },
  prep: { box: "bg-white/5 ring-1 ring-white/15", head: "text-white", num: "bg-white/10 text-white" },
  ready: { box: "bg-emerald-600/25 ring-2 ring-emerald-400", head: "text-emerald-300", num: "bg-emerald-500 text-white" },
} as const;

function Column({ title, hint, tone, children }: { title: string; hint: string; tone: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <section className={`flex min-h-0 flex-col rounded-3xl p-5 ${TONES[tone].box}`}>
      <h2 className={`text-4xl font-black uppercase tracking-wide ${TONES[tone].head}`}>{title}</h2>
      <p className="mb-4 text-lg text-white/60">{hint}</p>
      <div className="flex min-h-0 flex-1 flex-wrap content-start gap-3 overflow-hidden">{children}</div>
    </section>
  );
}

function Num({ n, tone, fresh }: { n: number; tone: keyof typeof TONES; fresh?: boolean }) {
  const big = tone === "ready";
  return (
    <span className={`grid place-items-center rounded-2xl font-black tabular-nums ${TONES[tone].num} ${big ? "h-28 min-w-36 px-4 text-7xl" : "h-20 min-w-24 px-3 text-5xl"} ${fresh ? "kiosk-pulse" : ""}`}>
      {n}
    </span>
  );
}
