"use client";

import { useState } from "react";
import { button, buttonGhost, ErrorNote, input, Loading, PageHeader } from "@/components/panel/ui";
import { restaurantFetch } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";

type Status = "BOOKED" | "SEATED" | "NO_SHOW" | "CANCELLED";
type Reservation = { id: string; customerName: string; customerPhone: string; partySize: number; at: string; tableNumber: number | null; note: string | null; status: Status; createdBy: string | null; statusBy: string | null };
type DayList = { day: string; reservations: Reservation[]; upcoming: number };

// Lomé vit à l'heure UTC : les jours et les heures s'écrivent et se lisent en UTC.
const today = () => new Date().toISOString().slice(0, 10);
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const hhmm = (iso: string) => iso.slice(11, 16);

const STATUS: Record<Status, { label: string; tone: string }> = {
  BOOKED: { label: "Réservée", tone: "bg-sky-100 text-sky-800" },
  SEATED: { label: "Client arrivé", tone: "bg-emerald-100 text-emerald-800" },
  NO_SHOW: { label: "Pas venue", tone: "bg-amber-100 text-amber-900" },
  CANCELLED: { label: "Annulée", tone: "bg-stone-200 text-stone-600" },
};

// Réservations de table notées par l'équipe (au téléphone, au comptoir) : la liste du jour, l'arrivée des clients et
// une table qui ne peut pas être prise deux fois à moins de 2 heures d'écart.
export default function ReservationsPage() {
  const [day, setDay] = useState(today);
  const { data, error, reload } = useRestaurant<DayList>(`/reservations?day=${day}`);
  const action = useRestaurantAction();
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ date: today(), time: "19:00", customerName: "", customerPhone: "", partySize: "2", tableNumber: "", note: "" });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await restaurantFetch("/reservations", {
        method: "POST",
        body: {
          customerName: form.customerName.trim(),
          customerPhone: form.customerPhone.trim(),
          partySize: Number(form.partySize),
          at: `${form.date}T${form.time}:00Z`,
          tableNumber: form.tableNumber.trim() ? Number(form.tableNumber) : null,
          note: form.note.trim() || undefined,
        },
      });
      setAdding(false);
      setForm((f) => ({ ...f, customerName: "", customerPhone: "", partySize: "2", tableNumber: "", note: "" }));
      if (form.date !== day) setDay(form.date);
      else await reload();
    });
  };
  const status = (id: string, s: Status) =>
    action.run(async () => {
      await restaurantFetch(`/reservations/${id}/status`, { method: "POST", body: { status: s } });
      await reload();
    });

  if (error) return <ErrorNote message={error} />;

  const list = data?.reservations ?? [];
  const guests = list.filter((r) => r.status === "BOOKED" || r.status === "SEATED").reduce((n, r) => n + r.partySize, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        icon="clock"
        title="Réservations"
        description="Notez les réservations prises au téléphone ou au comptoir. Une table ne peut pas être réservée deux fois à moins de 2 heures d'écart."
        actions={
          <button onClick={() => setAdding((a) => !a)} className={button}>
            {adding ? t("Fermer") : t("Nouvelle réservation")}
          </button>
        }
      />
      <ErrorNote message={action.error} />

      {adding && (
        <form onSubmit={save} className="grid gap-3 rounded-2xl border border-stone-200 bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">
            {t("Jour")}
            <input type="date" required value={form.date} min={today()} onChange={set("date")} className={`${input} mt-1`} />
          </label>
          <label className="text-sm">
            {t("Heure (Lomé)")}
            <input type="time" required value={form.time} onChange={set("time")} className={`${input} mt-1`} />
          </label>
          <label className="text-sm">
            {t("Nom du client")}
            <input required minLength={2} maxLength={80} value={form.customerName} onChange={set("customerName")} className={`${input} mt-1`} />
          </label>
          <label className="text-sm">
            {t("Téléphone")} <span className="text-stone-500">({t("facultatif")})</span>
            <input type="tel" inputMode="tel" pattern="\+?[0-9 ]{8,15}" value={form.customerPhone} onChange={set("customerPhone")} className={`${input} mt-1`} />
          </label>
          <label className="text-sm">
            {t("Personnes")}
            <input type="number" required min={1} max={200} value={form.partySize} onChange={set("partySize")} className={`${input} mt-1`} />
          </label>
          <label className="text-sm">
            {t("Table")} <span className="text-stone-500">({t("facultatif")})</span>
            <input type="number" min={1} max={999} value={form.tableNumber} onChange={set("tableNumber")} className={`${input} mt-1`} />
          </label>
          <label className="text-sm sm:col-span-2">
            {t("Remarque")} <span className="text-stone-500">({t("facultatif")})</span>
            <input maxLength={300} value={form.note} onChange={set("note")} placeholder={t("Ex. anniversaire, chaise bébé")} className={`${input} mt-1`} />
          </label>
          <div className="sm:col-span-2 lg:col-span-4">
            <button className={button}>{t("Enregistrer la réservation")}</button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setDay((d) => shift(d, -1))} className={buttonGhost} aria-label={t("Jour précédent")}>
          ‹
        </button>
        <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className={`${input} w-auto`} />
        <button onClick={() => setDay((d) => shift(d, 1))} className={buttonGhost} aria-label={t("Jour suivant")}>
          ›
        </button>
        {day !== today() && (
          <button onClick={() => setDay(today())} className={buttonGhost}>
            {t("Aujourd'hui")}
          </button>
        )}
        {data && (
          <p className="ml-auto text-sm text-stone-600">
            {t("{n} réservation(s) · {g} personne(s) attendue(s) · {u} à venir en tout", { n: list.length, g: guests, u: data.upcoming })}
          </p>
        )}
      </div>

      {!data ? (
        <Loading />
      ) : list.length === 0 ? (
        <p className="rounded-2xl bg-surface p-6 text-center text-stone-500">{t("Aucune réservation ce jour-là.")}</p>
      ) : (
        <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-surface">
          {list.map((r) => (
            <li key={r.id} className={`flex flex-wrap items-center gap-3 p-4 ${r.status === "CANCELLED" ? "opacity-60" : ""}`}>
              <span className="w-14 text-lg font-bold tabular-nums">{hhmm(r.at)}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {r.customerName} · {t("{n} pers.", { n: r.partySize })}
                  {r.tableNumber != null && <> · {t("Table {number}", { number: r.tableNumber })}</>}
                </p>
                <p className="text-sm text-stone-500">
                  {r.customerPhone && (
                    <a href={`tel:${r.customerPhone.replace(/\s/g, "")}`} className="text-emerald-700 underline">
                      {r.customerPhone}
                    </a>
                  )}
                  {r.note && <> · {r.note}</>}
                  {r.createdBy && <> · {t("notée par {name}", { name: r.createdBy })}</>}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS[r.status].tone}`}>{t(STATUS[r.status].label)}</span>
              <div className="flex gap-2">
                {r.status === "BOOKED" ? (
                  <>
                    <button onClick={() => status(r.id, "SEATED")} className={button}>
                      {t("Arrivé")}
                    </button>
                    <button onClick={() => status(r.id, "NO_SHOW")} className={buttonGhost}>
                      {t("Pas venu")}
                    </button>
                    <button onClick={() => status(r.id, "CANCELLED")} className={buttonGhost}>
                      {t("Annuler")}
                    </button>
                  </>
                ) : (
                  <button onClick={() => status(r.id, "BOOKED")} className={buttonGhost}>
                    {t("Remettre en réservée")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
