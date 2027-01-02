"use client";

import { useEffect, useState } from "react";
import { button, buttonGhost, Card, ErrorNote, input, Loading, PageHeader, SectionNav, StickyActions } from "@/components/panel/ui";
import OpeningHoursEditor from "@/components/panel/OpeningHoursEditor";
import { PhotoField } from "@/components/panel/MenuEditor";
import { DURATIONS } from "@/components/panel/partner";
import { restaurantFetch, restaurantUploadImage, type Me, type OpeningSlot } from "@/lib/restaurant";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";
import { useT } from "@/lib/i18n/client";

// Sommaire de la page (refonte du 02/01) : elle faisait 4 écrans sur téléphone.
const SECTIONS = [
  { id: "ouverture", label: "Ouverture" },
  { id: "horaires", label: "Horaires" },
  { id: "commande", label: "Commande" },
  { id: "informations", label: "Informations" },
  { id: "mentions", label: "Tickets" },
];

export default function RestaurantSettingsPage() {
  const { data, error, reload } = useRestaurant<Me>("/me");
  const action = useRestaurantAction();
  const [hours, setHours] = useState<OpeningSlot[]>([]);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false); // logo en cours d'envoi : on attend avant d'enregistrer
  const t = useT();

  useEffect(() => {
    if (data) setHours(data.openingHours);
  }, [data]);
  // Le bouton Ouvert/Fermé de l'en-tête change aussi l'ouverture.
  useEffect(() => {
    window.addEventListener("zedeka:status-changed", reload);
    return () => window.removeEventListener("zedeka:status-changed", reload);
  }, [reload]);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const owner = data.account.role === "OWNER";

  const toggleClosed = () =>
    action.run(async () => {
      await restaurantFetch("/settings", { method: "PATCH", body: { temporarilyClosed: !data.temporarilyClosed } });
      await reload();
      window.dispatchEvent(new Event("zedeka:settings-changed"));
    });
  // « Fermer un moment » : 30 min, 1 heure ou jusqu'à demain, d'un geste (écran validé le 25/12).
  const closeFor = (duration: string) =>
    action.run(async () => {
      await restaurantFetch("/status", { method: "PATCH", body: { open: false, duration } });
      await reload();
      window.dispatchEvent(new Event("zedeka:status-changed"));
    });

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setSaved(false);
        const ok = await action.run(async () => {
          await restaurantFetch("/settings", {
            method: "PATCH",
            body: {
              openingHours: hours,
              minOrderAmount: Number(f.get("minOrderAmount")),
              deliveryTimeMin: Number(f.get("deliveryTimeMin")),
              deliveryTimeMax: Number(f.get("deliveryTimeMax")),
              // Numéro, adresse et logo : le gérant seulement (la manageuse les voit sans les changer).
              ...(owner
                ? {
                    phone: String(f.get("phone")).trim(),
                    address: String(f.get("address")).trim(),
                    logoUrl: String(f.get("logoUrl") ?? "").trim() || null,
                    payoutPhone: String(f.get("payoutPhone") ?? "").trim(),
                    legalName: String(f.get("legalName") ?? "").trim() || null,
                    nif: String(f.get("nif") ?? "").trim() || null,
                    rccm: String(f.get("rccm") ?? "").trim() || null,
                  }
                : {}),
            },
          });
          await reload();
          window.dispatchEvent(new Event("zedeka:settings-changed"));
        });
        setSaved(ok);
      }}
      className="space-y-4"
    >
      <PageHeader icon="settings" title="Horaires et réglages" description="Ouverture, horaires de la semaine, montant minimum et informations affichées aux clients." />
      <SectionNav sections={SECTIONS} />

      <section id="ouverture" className="scroll-mt-36">
        <Card title="Ouverture" icon="store">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              {data.availability.open ? (
                <span className="font-medium text-emerald-700">{t("Ouvert : les clients peuvent commander.")}</span>
              ) : (
                <span className="font-medium text-amber-800">{t("Fermé : {reason}", { reason: data.availability.reason ?? "" })}</span>
              )}
            </p>
            <button type="button" onClick={toggleClosed} className={data.temporarilyClosed ? button : buttonGhost}>
              {data.temporarilyClosed ? t("Rouvrir maintenant") : t("Fermer temporairement")}
            </button>
          </div>
          {!data.temporarilyClosed && data.availability.open && (
            <div className="mt-3">
              <p className="mb-2 text-sm font-semibold">{t("Fermer un moment")}</p>
              <div className="grid grid-cols-3 gap-2">
                {DURATIONS.filter((d) => d.value !== "indefinite").map((d) => (
                  <button key={d.value} type="button" onClick={() => closeFor(d.value)} className={buttonGhost}>
                    {t(d.label)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="mt-2 text-xs text-stone-500">{t("Les clients ne peuvent plus commander jusqu'à la réouverture, quels que soient les horaires.")}</p>
        </Card>
      </section>

      <section id="horaires" className="scroll-mt-36">
        <Card title="Horaires" icon="clock">
          <OpeningHoursEditor hours={hours} onChange={setHours} />
        </Card>
      </section>

      <section id="commande" className="scroll-mt-36">
        <Card title="Commande et livraison" icon="bag">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              {t("Montant minimum (FCFA)")}
              <input name="minOrderAmount" type="number" min={0} step={100} defaultValue={data.minOrderAmount} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("Délai minimum (min)")}
              <input name="deliveryTimeMin" type="number" min={5} max={180} defaultValue={data.deliveryTimeMin} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("Délai maximum (min)")}
              <input name="deliveryTimeMax" type="number" min={5} max={240} defaultValue={data.deliveryTimeMax} className={`${input} mt-1`} />
            </label>
          </div>
        </Card>
      </section>

      <section id="informations" className="scroll-mt-36">
        <Card title="Informations" icon="user">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t("Téléphone")}
              <input name="phone" required disabled={!owner} defaultValue={data.phone} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("Adresse")}
              <input name="address" required disabled={!owner} defaultValue={data.address} className={`${input} mt-1`} />
            </label>
            {owner && (
              <label className="text-sm sm:col-span-2">
                {t("Mobile money pour les reversements")}
                <input name="payoutPhone" type="tel" defaultValue={data.payoutPhone ?? ""} placeholder={t("ex. 90 12 34 56")} className={`${input} mt-1`} />
                <span className="mt-1 block text-xs text-stone-500">{t("Zedeka peut vous verser vos relevés sur ce numéro. Laissez vide pour être payé en espèces.")}</span>
              </label>
            )}
            <div className="text-sm sm:col-span-2">
              <p className="mb-1">{t("Logo")}</p>
              <PhotoField key={data.logoUrl ?? ""} name="logoUrl" kind="logo" className="" disabled={!owner} initial={data.logoUrl} upload={(photo) => restaurantUploadImage("/images", photo)} onBusy={setUploading} />
            </div>
          </div>
          {!owner && <p className="mt-2 text-xs text-stone-500">{t("Le numéro, l'adresse et le logo sont réservés au gérant.")}</p>}
        </Card>
      </section>

      {/* Module B étape 1 : mentions imprimées sur les tickets et bons. La facture certifiée OTR viendra plus tard. */}
      <section id="mentions" className="scroll-mt-36">
        <Card title="Mentions légales sur les tickets" icon="receipt">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              {t("Raison sociale (facultatif)")}
              <input name="legalName" maxLength={120} disabled={!owner} defaultValue={data.legalName ?? ""} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("NIF")}
              <input name="nif" maxLength={30} disabled={!owner} defaultValue={data.nif ?? ""} className={`${input} mt-1`} />
            </label>
            <label className="text-sm">
              {t("RCCM")}
              <input name="rccm" maxLength={40} disabled={!owner} defaultValue={data.rccm ?? ""} className={`${input} mt-1`} />
            </label>
          </div>
          <p className="mt-2 text-xs text-stone-500">{t("Imprimés sous votre nom sur les bons de commande. Laissez vide pour ne rien imprimer.")}</p>
          <p className="mt-2 text-xs text-stone-500">
            {t("Commission Zedeka : {rate} % · Zone : {zone} · Page client : /r/{slug}", { rate: Math.max(data.commissionRate ?? 0, 5), zone: data.zone?.name ?? t("non définie"), slug: data.slug })}
          </p>
        </Card>
      </section>

      <ErrorNote message={action.error} />
      <StickyActions>
        {saved && <span className="self-center text-sm text-emerald-700">{t("Enregistré")}</span>}
        <button className={button} disabled={uploading}>{t("Enregistrer")}</button>
      </StickyActions>
    </form>
  );
}
