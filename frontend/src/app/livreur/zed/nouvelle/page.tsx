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
  const [name, setName] = useState("");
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
          ...(name.trim() ? { customerName: name.trim() } : {}),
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

  return (
    <div>
      <TopBar title="Enregistrer une course" back="/livreur" />
      <form onSubmit={submit} className="space-y-4 p-4">
        <p className="text-[14px] text-stone-600">{t("Un client vous arrête ou vous appelle directement : notez la course ici pour qu'elle compte.")}</p>

        <fieldset className={`${card} space-y-3 p-4`}>
          <legend className="sr-only">{t("Client")}</legend>
          <p className="font-bold" aria-hidden="true">
            {t("Client")}
          </p>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" placeholder={t("Numéro du client (8 chiffres)")} aria-label={t("Numéro du client")} className={input} required />
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t("Nom du client (facultatif)")} aria-label={t("Nom du client")} className={input} />
        </fieldset>

        <fieldset className={`${card} space-y-3 p-4`}>
          <legend className="sr-only">{t("Itinéraire")}</legend>
          <p className="font-bold" aria-hidden="true">
            {t("Itinéraire")}
          </p>
          <div className="flex items-center gap-3">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-emerald-600 text-[12px] font-bold text-white" aria-hidden="true">
              A
            </span>
            <input value={landmark} onChange={(e) => setLandmark(e.target.value)} maxLength={120} placeholder={t("Départ (repère, facultatif)")} aria-label={t("Départ")} className={input} />
          </div>
          <p className="pl-10 text-[12px] text-stone-500">
            {gps === "ok" ? t("Position de départ prise par le GPS.") : gps === "wait" ? t("Recherche de votre position…") : t("GPS indisponible : votre dernière position connue sera utilisée.")}
          </p>
          {stops.map((s, i) => (
            <div key={i} className="flex items-center gap-3">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-bold ${i === stops.length - 1 ? "bg-ink-deep text-white" : "bg-sun text-ink-deep"}`} aria-hidden="true">
                {i + 1}
              </span>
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
            <button type="button" onClick={() => setStops((s) => [...s, ""])} className="ml-10 text-[15px] font-semibold text-emerald-700">
              + {t("Ajouter un arrêt")}
            </button>
          )}
        </fieldset>

        <fieldset className={`${card} p-4`}>
          <legend className="sr-only">{t("Prix convenu (facultatif)")}</legend>
          <p className="font-bold" aria-hidden="true">
            {t("Prix convenu (facultatif)")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {QUICK_PRICES.map((p) => (
              <button
                type="button"
                key={p}
                onClick={() => setPrice(price === String(p) ? "" : String(p))}
                aria-pressed={price === String(p)}
                className={`min-w-16 rounded-full border px-4 py-2 text-[15px] font-semibold tabular-nums ${price === String(p) ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-stone-300 bg-surface"}`}
              >
                {p}
              </button>
            ))}
          </div>
          <input value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder={t("Autre montant (FCFA)")} aria-label={t("Prix convenu")} className={`${input} mt-3`} />
        </fieldset>

        <label className={`${card} flex items-center gap-3 p-4`}>
          <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} className="h-5 w-5 accent-emerald-600" />
          <span className="text-[15px]">
            <span className="block font-semibold">{t("Course déjà terminée")}</span>
            <span className="block text-[13px] text-stone-500">{t("Cochez si vous l'enregistrez après l'avoir faite.")}</span>
          </span>
        </label>

        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={!ready} className={primary}>
          {busy ? t("Enregistrement…") : done ? t("Enregistrer la course") : t("Démarrer la course")}
        </button>
      </form>
    </div>
  );
}
