"use client";

import { isRequestModule, MODULE_EMOJI, REQUEST_MODULES, type RequestModule } from "@/lib/serviceRequests";
import { adminFetch, EMPLOYMENT_LABEL, roleOf, seesEverything, useStaff, VEHICLE_LABEL, type AdminZone, type Driver, type Employment, type Vehicle } from "@/lib/admin";
import { fcfa } from "@/lib/api";
import { button, buttonGhost, Card, ErrorNote, input, Loading, PageHeader } from "../ui";
import { Field, FormSheet, SheetActions, SheetSection } from "@/components/panel/ui";
import { input as appInput, primary } from "@/app/app/ui";
import { useAction, useAdmin } from "../useAdmin";
import { useT } from "@/lib/i18n/client";
import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Icon } from "@/components/panel/icons";
import { ConfirmDelete } from "../ConfirmDelete";
import { DriverDocs, missingDocs } from "./DriverDocs";
import { DriverBag } from "./DriverBag";
import { DriverFee } from "./DriverFee";

// Rayons de livraison proposés pour un salarié (km). La limite générale au retrait est de 15 km.
const RADIUS_KM = Array.from({ length: 15 }, (_, i) => i + 1);

const SERVICE_NAME: Record<RequestModule, string> = { ERRAND: "Courses pour moi", GAS: "Gaz et eau", LAUNDRY: "Lessive", CLEANING: "Ménage", REPAIR: "Dépannage" };

// Ce que le livreur peut faire en plus des livraisons : il reçoit les demandes de ces services.
function ServiceCodes({ driver, editable, onChange }: { driver: Driver; editable: boolean; onChange: (codes: RequestModule[]) => void }) {
  const t = useT();
  const codes = (driver.serviceCodes ?? "").split(",").filter(isRequestModule);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1" role="group" aria-label={t("Services de {name}", { name: driver.name })}>
      <span className="mr-1 text-sm text-stone-500">{t("Peut faire")} :</span>
      {REQUEST_MODULES.map((c) => {
        const on = codes.includes(c);
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            disabled={!editable}
            onClick={() => onChange(on ? codes.filter((x) => x !== c) : [...codes, c])}
            className={`rounded-[8px] px-2 py-1 text-[13px] font-semibold disabled:cursor-default ${on ? "bg-emerald-600 text-white" : "bg-stone-100 text-stone-500"}`}
          >
            {MODULE_EMOJI[c]} {t(SERVICE_NAME[c])}
          </button>
        );
      })}
      {!codes.length && <span className="text-[12px] text-stone-400">{t("livraisons seulement")}</span>}
    </div>
  );
}

// Pièces notées à l'inscription en ligne (selon l'engin), à vérifier au bureau avant de valider.
function signupDocuments(d: Driver): string[] {
  try {
    const list = JSON.parse(d.signupDocuments ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// Grand écran (1280 px et plus) : la fiche s'affiche à droite du tableau.
const WIDE = "(min-width: 1280px)";
function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

export default function DriversPage() {
  const { data, error, reload } = useAdmin<Driver[]>("/drivers");
  const zones = useAdmin<AdminZone[]>("/zones");
  const action = useAction();
  const t = useT();
  // Ajout, identité, statut salarié et suppression des livreurs : directeur et administrateur adjoint.
  // Salaires : directeur seulement.
  const role = roleOf(useStaff());
  const director = role === "DIRECTOR";
  const manages = seesEverything(role);

  const patch = (id: string, body: Partial<Driver> & { pin?: string }) =>
    action.run(async () => {
      await adminFetch(`/drivers/${id}`, { method: "PATCH", body });
      await reload();
    });

  // Services à la demande du livreur (courses, gaz, lessive, ménage, dépannage).
  const setServices = (d: Driver, codes: RequestModule[]) =>
    action.run(async () => {
      await adminFetch(`/service-providers/${d.id}`, { method: "PATCH", body: { codes } });
      await reload();
    });

  // Avec des courses passées, le livreur reste dans l'historique (commandes, remises, rapports) sous son nom,
  // mais son compte est fermé et son numéro, son e-mail et son code PIN effacés.
  // Il faut taper « supprimer » dans la fenêtre de confirmation.
  const [removing, setRemoving] = useState<Driver | null>(null);
  // Nouveau livreur : formulaire dans une fenêtre du bas (refonte du 02/01) au lieu d'une grille sous la liste.
  const [adding, setAdding] = useState(false);
  const [employment, setEmployment] = useState("STAFF");
  const remove = (d: Driver) =>
    action.run(async () => {
      await adminFetch(`/drivers/${d.id}`, { method: "DELETE" });
      await reload();
    });

  // Candidatures livraison seulement : un conducteur Zed inscrit seul (sans livraisons) se valide dans Zed.
  const pending = data?.filter((d) => d.status === "PENDING" && !(d.deliveries === false && d.zedStatus)) ?? [];
  const team = data?.filter((d) => d.status === "APPROVED") ?? [];
  const rejected = data?.filter((d) => d.status === "REJECTED") ?? [];
  const staff = team.filter((d) => d.active && d.employment === "STAFF");
  // Une ligne par livreur, le détail s'ouvre au clic ; filtres et recherche en haut (écran validé le 25/12).
  const [open, setOpen] = useState<string | null>(null);
  const [show, setShow] = useState<"ALL" | "ONLINE" | "DOCS">("ALL");
  const [q, setQ] = useState("");
  const online = team.filter((d) => d.online).length;
  const withMissing = team.filter((d) => missingDocs(d) > 0).length;
  const needle = q.trim().toLowerCase();
  const shown = team.filter(
    (d) =>
      (show === "ALL" || (show === "ONLINE" ? d.online : missingDocs(d) > 0)) &&
      (!needle || d.name.toLowerCase().includes(needle) || d.phone.replace(/\s/g, "").includes(needle.replace(/\s/g, ""))),
  );
  const payroll = staff.reduce((s, d) => s + (d.monthlySalary ?? 0), 0);
  const [menu, setMenu] = useState<string | null>(null);
  const wide = useWide();
  const openDriver = wide ? shown.find((d) => d.id === open) : undefined;

  // Fiche d'un livreur : sous sa ligne sur téléphone, à droite du tableau sur grand écran (écran validé le 25/12).
  const detail = (d: Driver) => (
    <section aria-label={t("Fiche de {name}", { name: d.name })} className="space-y-2 px-2 pb-3 pt-1">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className={`min-w-48 flex-1 ${d.active ? "" : "opacity-50"}`}>
        <p className="font-medium">
          <span className={`mr-1 inline-block h-2 w-2 rounded-full ${d.online ? "bg-emerald-500" : "bg-stone-300"}`} />
          {d.name}
          <span
            className={`ml-2 rounded-full px-2 py-1 text-xs font-medium ${d.employment === "STAFF" ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-600"}`}
          >
            {t(EMPLOYMENT_LABEL[d.employment])}
          </span>
        </p>
        <p className="text-sm text-stone-500">
          <a href={`tel:${d.phone.replace(/ /g, "")}`}>{d.phone}</a> ·{" "}
          <a href={`/admin/appels?avec=${encodeURIComponent(`driver:${d.id}`)}&appeler=1`} className="font-semibold text-emerald-700 hover:underline">
            {t("Appeler dans l'appli")}
          </a>{" "}
          · {t("{n} course(s) aujourd'hui", { n: d.ordersToday ?? 0 })}
          {d.hasPin === false && ` · ${t("sans code PIN")}`}
          {d.rating ? ` · ★ ${d.rating.toFixed(1)} (${d.ratingCount})` : ""}
          {director && d.employment === "STAFF" && ` · ${d.monthlySalary ? t("{amount} par mois", { amount: fcfa(d.monthlySalary) }) : t("salaire à saisir")}`}
        </p>
      </div>
      <div className="flex flex-wrap gap-1">
        <button onClick={() => patch(d.id, { online: !d.online })} className={buttonGhost} disabled={!d.active}>
          {d.online ? t("Hors ligne") : t("En ligne")}
        </button>
        {/* Désactiver et Supprimer rangés dans « … » pour éviter les erreurs (écran validé le 25/12). */}
        <div className="relative">
          <button type="button" onClick={() => setMenu(menu === d.id ? null : d.id)} aria-expanded={menu === d.id} aria-label={t("Plus d'actions")} className={`${buttonGhost} px-3!`}>
            ⋯
          </button>
          {menu === d.id && (
            <div className="absolute right-0 z-20 mt-1 grid min-w-40 rounded-lg border border-stone-200 bg-surface p-1 shadow-lg">
              <button type="button" onClick={() => (setMenu(null), patch(d.id, { active: !d.active, online: false }))} className="rounded-md px-3 py-2 text-left text-sm hover:bg-stone-100">
                {d.active ? t("Désactiver") : t("Activer")}
              </button>
              {manages && (
                <button type="button" onClick={() => (setMenu(null), setRemoving(d))} className="rounded-md px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50">
                  {t("Supprimer")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
    <div className="flex flex-wrap gap-2 text-sm">
      {manages && (
        <>
          <select
            aria-label={t("Statut de {name}", { name: d.name })}
            value={d.employment}
            onChange={(e) => patch(d.id, { employment: e.target.value as Employment })}
            className={`${input} w-auto!`}
          >
            {Object.entries(EMPLOYMENT_LABEL).map(([v, label]) => (
              <option key={v} value={v}>
                {t(label)}
              </option>
            ))}
          </select>
          <input
            key={d.email ?? "sans-email"}
            aria-label={t("E-mail de {name}", { name: d.name })}
            type="email"
            defaultValue={d.email ?? ""}
            placeholder={t("E-mail (connexion)")}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v !== (d.email ?? "")) patch(d.id, { email: v || null });
            }}
            className={`${input} w-56!`}
          />
          {director && d.employment === "STAFF" && (
            <label className="flex items-center gap-1">
              <input
                key={d.monthlySalary ?? "vide"}
                aria-label={t("Salaire mensuel de {name}", { name: d.name })}
                type="number"
                min={0}
                step={500}
                defaultValue={d.monthlySalary ?? ""}
                placeholder={t("Salaire mensuel")}
                onBlur={(e) => {
                  const v = e.target.value === "" ? null : Number(e.target.value);
                  if (v !== d.monthlySalary) patch(d.id, { monthlySalary: v });
                }}
                className={`${input} w-36!`}
              />
              {t("FCFA / mois")}
            </label>
          )}
        </>
      )}
      <select
        aria-label={t("Véhicule de {name}", { name: d.name })}
        value={d.vehicle}
        onChange={(e) => patch(d.id, { vehicle: e.target.value as Vehicle })}
        className={`${input} w-auto!`}
      >
        {Object.entries(VEHICLE_LABEL).map(([v, label]) => (
          <option key={v} value={v}>
            {t(label)}
          </option>
        ))}
      </select>
      <select
        aria-label={t("Zone de {name}", { name: d.name })}
        value={d.zoneId ?? ""}
        onChange={(e) => patch(d.id, { zoneId: e.target.value || null })}
        className={`${input} w-auto!`}
      >
        <option value="">{t("Toutes zones")}</option>
        {zones.data?.map((z) => (
          <option key={z.id} value={z.id}>
            {z.name}
          </option>
        ))}
      </select>
      {d.employment === "STAFF" ? (
        <select
          aria-label={t("Rayon de livraison de {name}", { name: d.name })}
          title={t("Rayon de livraison autour de sa position : on ne lui propose que les courses dont le retrait et le client sont dans ce rayon.")}
          value={d.deliveryRadiusKm ?? ""}
          onChange={(e) => patch(d.id, { deliveryRadiusKm: e.target.value ? Number(e.target.value) : null })}
          className={`${input} w-auto!`}
        >
          <option value="">{t("Rayon : sans limite")}</option>
          {RADIUS_KM.map((km) => (
            <option key={km} value={km}>
              {t("Rayon : {km} km", { km })}
            </option>
          ))}
        </select>
      ) : (
        <span className="self-center text-xs text-stone-500" title={t("Un livreur indépendant choisit son rayon dans son application.")}>
          {d.deliveryRadiusKm == null ? t("Rayon : sans limite (choisi par le livreur)") : t("Rayon : {km} km (choisi par le livreur)", { km: d.deliveryRadiusKm })}
        </span>
      )}
      <button
        onClick={() => {
          const pin = window.prompt(t("Nouveau code PIN de {name} (4 chiffres). Donnez-le-lui par téléphone ; il pourra le changer dans son profil.", { name: d.name }));
          if (pin) patch(d.id, { pin: pin.trim() });
        }}
        className={buttonGhost}
      >
        {d.hasPin === false ? t("Donner un code PIN") : t("Nouveau code PIN")}
      </button>
      {manages && d.employment === "FREELANCE" && (
        <Link href={`/admin/leasing?livreur=${d.id}`} className={buttonGhost}>
          {t("Moto en leasing")}
        </Link>
      )}
    </div>
    <ServiceCodes driver={d} editable={manages} onChange={(codes) => setServices(d, codes)} />
    <DriverDocs driver={d} showPhotos={manages} onSaved={reload} />
    {manages && d.employment === "FREELANCE" && <DriverBag driverId={d.id} />}
    {manages && d.employment === "FREELANCE" && <DriverFee driverId={d.id} />}
    </section>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        icon="rider"
        title="Livreurs"
        description={t("{n} livreur(s), {m} en ligne.", { n: team.length, m: online })}
        actions={
          manages && (
            <button onClick={() => setAdding(true)} className={button}>
              <Icon name="plus" className="h-4 w-4" /> {t("Ajouter un livreur")}
            </button>
          )
        }
      />
      <ErrorNote message={action.error ?? error} />
      {removing && (
        <ConfirmDelete title={t("Supprimer {name} ?", { name: removing.name })} error={action.error} onClose={() => setRemoving(null)} onConfirm={() => remove(removing)}>
          <p>{t("Son compte sera fermé et il ne pourra plus se connecter. Ses courses passées restent dans l'historique. Cette action est définitive.")}</p>
        </ConfirmDelete>
      )}
      {!data ? (
        <Loading />
      ) : (
        <>
          {pending.length > 0 && (
            <Card title={t("Candidatures à examiner ({n})", { n: pending.length })}>
              <ul className="divide-y divide-stone-100">
                {pending.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <p className="font-medium">{d.name}</p>
                      <p className="text-sm text-stone-500">
                        <a href={`tel:${d.phone.replace(/ /g, "")}`}>{d.phone}</a> · {t(VEHICLE_LABEL[d.vehicle])}
                        {d.plate ? ` · ${d.plate}` : ""}
                        {d.zone ? ` · ${d.zone.name}` : ""}
                      </p>
                      {signupDocuments(d).length > 0 && (
                        <p className="text-sm text-stone-500">
                          {t("Pièces à vérifier")} : {signupDocuments(d).join(", ")}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-1">
                      <button onClick={() => patch(d.id, { status: "APPROVED" })} className={button}>
                        {t("Valider")}
                      </button>
                      <button onClick={() => patch(d.id, { status: "REJECTED" })} className={buttonGhost}>
                        {t("Refuser")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Équipe">
            {director && staff.length > 0 && (
              <p className="mb-2 rounded-lg bg-stone-50 p-3 text-sm text-stone-700">
                {t("{n} salarié(s) actif(s) · masse salariale", { n: staff.length })} <strong>{fcfa(payroll)}</strong>{" "}
                {t("par mois. Les courses leur sont attribuées d'office et ils ne touchent pas de part par course.")}
              </p>
            )}
            {team.length === 0 && <p className="text-sm text-stone-500">{t("Aucun livreur pour l'instant.")}</p>}
            {team.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {(
                  [
                    ["ALL", t("Tous · {n}", { n: team.length })],
                    ["ONLINE", t("En ligne · {n}", { n: online })],
                    ["DOCS", t("Pièces manquantes · {n}", { n: withMissing })],
                  ] as const
                ).map(([v, label]) => (
                  <button key={v} type="button" onClick={() => setShow(v)} aria-pressed={show === v} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${show === v ? "bg-ink text-white" : "bg-stone-100 text-stone-700"}`}>
                    {label}
                  </button>
                ))}
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Nom ou téléphone")} aria-label={t("Chercher un livreur")} className={`${input} ml-auto w-56!`} />
              </div>
            )}
            <div className={openDriver ? "grid grid-cols-[minmax(0,1fr)_400px] items-start gap-4" : ""}>
            <ul className="divide-y divide-stone-100">
              {shown.map((d) => {
                const miss = missingDocs(d);
                const isOpen = open === d.id;
                return (
                <li key={d.id} className="py-1">
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : d.id)}
                    aria-expanded={isOpen}
                    aria-label={t("Détails de {name}", { name: d.name })}
                    className={`grid w-full grid-cols-[1fr_auto] items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-stone-50 sm:grid-cols-[2fr_1fr_1fr_1fr_1.4fr_auto] ${d.active ? "" : "opacity-50"} ${isOpen ? "bg-emerald-50/60" : ""}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{d.name}</span>
                      <span className="block text-xs text-stone-500">{t(EMPLOYMENT_LABEL[d.employment])}</span>
                    </span>
                    <span className="hidden sm:block">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${d.online ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>{d.online ? t("En ligne") : t("Hors ligne")}</span>
                    </span>
                    <span className="hidden sm:block">{t("{n} course(s) aujourd'hui", { n: d.ordersToday ?? 0 })}</span>
                    <span className="hidden text-stone-600 sm:block">{t(VEHICLE_LABEL[d.vehicle])}{d.zone ? ` · ${d.zone.name.split(" – ")[0]}` : ""}</span>
                    <span className="hidden sm:block">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${miss ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>{miss ? t("{n} pièce(s) manquante(s)", { n: miss }) : t("Complet")}</span>
                    </span>
                    <Icon name="chevron" className={`h-4 w-4 text-stone-400 transition ${isOpen ? "rotate-90" : ""}`} />
                  </button>
                  {isOpen && !wide && detail(d)}
                </li>
                );
              })}
            </ul>
            {openDriver && <aside className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-xl border border-stone-200 p-2">{detail(openDriver)}</aside>}
            </div>
            {manages && adding && (
              <FormSheet title="Nouveau livreur" onClose={() => setAdding(false)}>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const ok = await action.run(async () => {
                      await adminFetch("/drivers", {
                        method: "POST",
                        body: {
                          name: f.get("name"),
                          phone: f.get("phone"),
                          vehicle: f.get("vehicle"),
                          zoneId: f.get("zoneId") || null,
                          employment: f.get("employment"),
                          monthlySalary: f.get("employment") === "STAFF" && f.get("monthlySalary") ? Number(f.get("monthlySalary")) : null,
                          pin: f.get("pin") || undefined,
                          email: f.get("email") || null,
                        },
                      });
                      await reload();
                    });
                    if (ok) setAdding(false);
                  }}
                  className="space-y-6"
                >
                  <SheetSection title="1 · Identité">
                    <Field label="Nom">
                      <input name="name" required autoFocus className={appInput} />
                    </Field>
                    <Field label="Téléphone">
                      <input name="phone" required type="tel" inputMode="tel" placeholder="90 12 34 56" className={appInput} />
                    </Field>
                    <Field label="E-mail (facultatif)">
                      <input name="email" type="email" placeholder="nom@exemple.com" className={appInput} />
                    </Field>
                  </SheetSection>
                  <SheetSection title="2 · Statut">
                    <Field label="Statut du nouveau livreur">
                      <select name="employment" value={employment} onChange={(e) => setEmployment(e.target.value)} className={appInput}>
                        {Object.entries(EMPLOYMENT_LABEL).map(([v, label]) => (
                          <option key={v} value={v}>
                            {t(label)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {director && employment === "STAFF" && (
                      <Field label="Salaire mensuel (salarié)">
                        <input name="monthlySalary" type="number" min={0} step={500} placeholder="FCFA" className={appInput} />
                      </Field>
                    )}
                  </SheetSection>
                  <SheetSection title="3 · Véhicule et zone">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Véhicule">
                        <select name="vehicle" defaultValue="MOTO" className={appInput}>
                          {Object.entries(VEHICLE_LABEL).map(([v, label]) => (
                            <option key={v} value={v}>
                              {t(label)}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Zone">
                        <select name="zoneId" defaultValue="" className={appInput}>
                          <option value="">{t("Toutes zones")}</option>
                          {zones.data?.map((z) => (
                            <option key={z.id} value={z.id}>
                              {z.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </SheetSection>
                  <SheetSection title="4 · Connexion">
                    <Field
                      label="Code PIN de départ"
                      hint="Facultatif. Le livreur se connecte avec son numéro ou son e-mail et ce code PIN. Sans code, il en crée un après un code reçu par WhatsApp, SMS ou e-mail."
                    >
                      <input name="pin" inputMode="numeric" pattern="\d{4}" maxLength={4} placeholder={t("4 chiffres")} className={appInput} />
                    </Field>
                  </SheetSection>
                  <SheetActions>
                    <button className={primary}>{t("Ajouter un livreur")}</button>
                  </SheetActions>
                </form>
              </FormSheet>
            )}
          </Card>

          {rejected.length > 0 && (
            <Card title="Candidatures refusées">
              <ul className="text-sm text-stone-500">
                {rejected.map((d) => (
                  <li key={d.id} className="flex items-center justify-between py-1">
                    {d.name} · {d.phone}
                    <button onClick={() => patch(d.id, { status: "APPROVED" })} className="text-emerald-700">
                      {t("Valider quand même")}
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
