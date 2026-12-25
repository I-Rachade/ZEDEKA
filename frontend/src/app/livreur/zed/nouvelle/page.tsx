"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/panel/icons";
import { card, input, primary, TopBar } from "@/app/app/ui";
import { driverFetch, type ZedRide } from "@/lib/driver";
import { useT } from "@/lib/i18n/client";
import { useDriver } from "../../DriverShell";

const MAX_STOPS = 8;
const QUICK_PRICES = [500, 1000, 1500];

// Enregistrer une course : un client arrête le livreur dans la rue ou l'appelle directement. Le livreur note le client,
// un ou plusieurs arrêts (départ → arrêt 1 → arrêt 2 …) et le prix convenu. La course s'ouvre « client à bord »,
// ou est enregistrée directement comme terminée si elle est déjà faite.
export default function NewDriverRide() {
  const router = useRouter();
  const t = useT();
  const { reload } = useDriver();
  const [phone, setPhone] = useState("");
  const [other, setOther] = useState(false);
  const [landmark, setLandmark] = useState("");
  const [stops, setStops] = useState<string[]>([""]);
  const [price, setPrice] = useState("");
  const [done, setDone] = useState(false);
  const [pos, setPos] = useState<{ latitude: number; longitude: number } | null>(null);
  const [gps, setGps] = useState<"wait" | "ok" | "off">("wait");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setGps("off");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPos({ latitude: p.coords.latitude, longitude: p.coords.longitude });
        setGps("ok");
      },
      () => setGps("off"),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  }, []);

  const setStop = (i: number, v: string) => setStops((s) => s.map((x, j) => (j === i ? v : x)));
  const removeStop = (i: number) => setStops((s) => (s.length > 1 ? s.filter((_, j) => j !== i) : s));
  const filled = stops.map((s) => s.trim()).filter(Boolean);
  const ready = phone.replace(/\D/g, "").length >= 8 && filled.length > 0 && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ride = await driverFetch<ZedRide>("/zed/rides", {
        method: "POST",
        body: {
          customerPhone: phone,
          ...(pos ?? {}),
          ...(landmark.trim() ? { landmark: landmark.trim() } : {}),
          stops: filled,
          ...(Number(price) > 0 ? { price: Number(price) } : {}),
          ...(done ? { done: true } : {}),
        },
      });
      await reload();
      router.replace(done ? "/livreur" : `/livreur/zed/course/${ride.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  // Un seul bloc (client, trajet, prix), départ « Ici » par défaut, prix en 4 boutons, bouton fixe en bas (écran validé le 25/12).
  return (
    <div>
      <TopBar title="Course hors appli" back="/livreur" />
      <form onSubmit={submit} className="space-y-4 p-4 pb-28">
        <p className="text-[14px] text-stone-600">{t("Un client vous arrête dans la rue ou vous appelle : notez la course pour qu'elle compte.")}</p>

        <section className={`${card} space-y-4 p-4`}>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold">{t("Téléphone du client")}</span>
            <span className="flex items-center gap-2">
              <span className="rounded-xl bg-stone-100 px-3 py-3 font-semibold">+228</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" placeholder="90 00 00 00" aria-label={t("Numéro du client")} className={input} required />
            </span>
          </label>

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[13px] font-semibold">{t("Trajet")}</legend>
            <div className="flex items-center gap-3">
              <span className="ml-2 h-3 w-3 shrink-0 rounded-full bg-emerald-600" aria-hidden="true" />
              <input value={landmark} onChange={(e) => setLandmark(e.target.value)} maxLength={120} placeholder={gps === "wait" ? t("Recherche de votre position…") : t("Ici (ma position)")} aria-label={t("Départ")} className={input} />
            </div>
            {stops.map((s, i) => (
              <div key={i} className="flex items-center gap-3">
                <span className={`ml-2 h-3 w-3 shrink-0 ${i === stops.length - 1 ? "bg-ink-deep" : "rounded-full bg-sun"}`} aria-hidden="true" />
                <input
                  value={s}
                  onChange={(e) => setStop(i, e.target.value)}
                  maxLength={120}
                  placeholder={stops.length === 1 ? t("Destination") : i === stops.length - 1 ? t("Arrêt {n} (arrivée)", { n: i + 1 }) : t("Arrêt {n}", { n: i + 1 })}
                  aria-label={t("Arrêt {n}", { n: i + 1 })}
                  className={input}
                  required={i === 0}
                />
                {stops.length > 1 && (
                  <button type="button" onClick={() => removeStop(i)} aria-label={t("Retirer l'arrêt {n}", { n: i + 1 })} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-red-700">
                    <Icon name="close" className="h-5 w-5" />
                  </button>
                )}
              </div>
            ))}
            {stops.length < MAX_STOPS && (
              <button type="button" onClick={() => setStops((s) => [...s, ""])} className="ml-7 text-[14px] font-semibold text-emerald-700">
                + {t("Ajouter un arrêt")}
              </button>
            )}
          </fieldset>

          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold">{t("Prix convenu (facultatif)")}</legend>
            <div className="grid grid-cols-4 gap-2">
              {QUICK_PRICES.map((p) => (
                <button
                  type="button"
                  key={p}
                  onClick={() => (setOther(false), setPrice(price === String(p) ? "" : String(p)))}
                  aria-pressed={!other && price === String(p)}
                  className={`rounded-full border py-2.5 text-[14px] font-semibold tabular-nums ${!other && price === String(p) ? "border-ink-deep bg-ink-deep text-white" : "border-stone-300 bg-surface"}`}
                >
                  {`${p.toLocaleString("fr-FR")} F`}
                </button>
              ))}
              <button
                type="button"
                onClick={() => (setOther(true), setPrice(""))}
                aria-pressed={other}
                className={`rounded-full border py-2.5 text-[14px] font-semibold ${other ? "border-ink-deep bg-ink-deep text-white" : "border-stone-300 bg-surface"}`}
              >
                {t("Autre")}
              </button>
            </div>
            {other && <input value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} inputMode="numeric" autoFocus placeholder={t("Montant (FCFA)")} aria-label={t("Prix convenu")} className={`${input} mt-3`} />}
          </fieldset>
        </section>

        <label className={`${card} flex items-center gap-3 p-4`}>
          <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} className="h-5 w-5 accent-emerald-600" />
          <span className="text-[15px]">
            <span className="block font-semibold">{t("Course déjà terminée")}</span>
            <span className="block text-[13px] text-stone-500">{t("Cochez si vous l'enregistrez après l'avoir faite.")}</span>
          </span>
        </label>

        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md px-4 pb-3">
          <button disabled={!ready} className={`${primary} shadow-lg`}>
            {busy ? t("Enregistrement…") : done ? t("Enregistrer la course") : t("Démarrer la course")}
          </button>
        </div>
      </form>
    </div>
  );
}
