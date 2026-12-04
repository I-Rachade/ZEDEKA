"use client";

import Link from "next/link";
import { useState } from "react";
import { adminFetch } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader } from "../../ui";
import { useAction, useAdmin } from "../../useAdmin";

type Status = "IDENTIFIED" | "CONTACTED" | "MEETING" | "VISITED" | "CONTRACT_SENT" | "SIGNED" | "ACTIVE" | "LOST";
type Kind = "RESTAURANT" | "SHOP" | "ONLINE_SELLER" | "COMPANY" | "OTHER";
type Lead = {
  id: string;
  name: string;
  contact: string | null;
  phone: string | null;
  area: string | null;
  kind: Kind;
  source: string | null;
  status: Status;
  partnership: "EXCLUSIVE" | "BTOB" | null;
  commercial: string | null;
  note: string | null;
  nextAction: string | null;
  lastActionAt: string;
  activeAt: string | null;
  followUp: boolean;
};
type Row = { commercial: string; exclusiveMonth: number; btobWeek: number; exclusiveTarget: number; btobTarget: number };
type Data = { leads: Lead[]; scoreboard: Row[] };

// Les 7 étapes du contrat de la secrétaire (annexe 1), plus « perdu ».
const STATUS: Record<Status, string> = {
  IDENTIFIED: "1. Prospect identifié",
  CONTACTED: "2. Contacté",
  MEETING: "3. Rendez-vous planifié",
  VISITED: "4. Visite effectuée",
  CONTRACT_SENT: "5. Contrat envoyé",
  SIGNED: "6. Contrat signé",
  ACTIVE: "7. Partenaire actif",
  LOST: "Perdu",
};
const KIND: Record<Kind, string> = { RESTAURANT: "Restaurant", SHOP: "Boutique ou commerce", ONLINE_SELLER: "Vendeuse en ligne", COMPANY: "Entreprise", OTHER: "Autre" };
const PARTNERSHIP = { EXCLUSIVE: "Exclusif", BTOB: "BtoB" } as const;
const date = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

// Prospects et partenariats : suivi en 7 étapes, relance après 7 jours, résultats de chaque commercial.
export default function ProspectsPage() {
  const t = useT();
  const { data, error: loadError, reload } = useAdmin<Data>("/crm/prospects");
  const { error, run } = useAction();
  const [filter, setFilter] = useState<"OPEN" | "FOLLOW" | "ACTIVE" | "ALL">("OPEN");
  const [editing, setEditing] = useState<string | null>(null);

  const save = (id: string | null, body: Record<string, unknown>) =>
    run(async () => {
      await adminFetch(id ? `/crm/prospects/${id}` : "/crm/prospects", { method: id ? "PATCH" : "POST", body });
      setEditing(null);
      await reload();
    });

  const fields = (f: FormData) => {
    const v = (k: string) => String(f.get(k) ?? "").trim() || null;
    return {
      name: v("name"),
      contact: v("contact"),
      phone: v("phone"),
      area: v("area"),
      kind: v("kind"),
      source: v("source"),
      status: v("status"),
      partnership: v("partnership"),
      commercial: v("commercial"),
      nextAction: v("nextAction"),
      note: v("note"),
    };
  };

  const form = (lead: Lead | null) => (
    <form
      className="grid gap-2 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await save(lead?.id ?? null, fields(new FormData(e.currentTarget)));
        if (ok && !lead) e.currentTarget.reset();
      }}
    >
      <input name="name" required maxLength={120} defaultValue={lead?.name} placeholder={t("Nom du commerce")} className={input} />
      <select name="kind" defaultValue={lead?.kind ?? "RESTAURANT"} className={input} aria-label={t("Type")}>
        {Object.entries(KIND).map(([k, l]) => (
          <option key={k} value={k}>
            {t(l)}
          </option>
        ))}
      </select>
      <input name="contact" maxLength={120} defaultValue={lead?.contact ?? ""} placeholder={t("Gérant")} className={input} />
      <input name="phone" maxLength={30} defaultValue={lead?.phone ?? ""} placeholder={t("Téléphone")} className={input} />
      <input name="area" maxLength={80} defaultValue={lead?.area ?? ""} placeholder={t("Quartier")} className={input} />
      <input name="source" maxLength={80} defaultValue={lead?.source ?? ""} placeholder={t("Source de la piste")} className={input} />
      <select name="status" defaultValue={lead?.status ?? "IDENTIFIED"} className={input} aria-label={t("Étape")}>
        {Object.entries(STATUS).map(([k, l]) => (
          <option key={k} value={k}>
            {t(l)}
          </option>
        ))}
      </select>
      <select name="partnership" defaultValue={lead?.partnership ?? ""} className={input} aria-label={t("Partenariat")}>
        <option value="">{t("Partenariat : pas encore choisi")}</option>
        <option value="EXCLUSIVE">{t("Exclusif (boutique et toutes ses livraisons)")}</option>
        <option value="BTOB">{t("BtoB (livraisons, sans exclusivité)")}</option>
      </select>
      <input name="commercial" maxLength={80} defaultValue={lead?.commercial ?? ""} placeholder={t("Commercial")} className={input} />
      <input name="nextAction" maxLength={200} defaultValue={lead?.nextAction ?? ""} placeholder={t("Prochaine action")} className={input} />
      <textarea name="note" maxLength={1000} defaultValue={lead?.note ?? ""} placeholder={t("Compte rendu, formule proposée")} className={`${input} sm:col-span-2`} />
      <div className="flex gap-2 sm:col-span-2">
        <button className={button}>{lead ? t("Enregistrer") : t("Ajouter le prospect")}</button>
        {lead && (
          <button type="button" onClick={() => setEditing(null)} className={buttonGhost}>
            {t("Annuler")}
          </button>
        )}
      </div>
    </form>
  );

  const leads = (data?.leads ?? []).filter((l) =>
    filter === "ALL" ? true : filter === "ACTIVE" ? l.status === "ACTIVE" : filter === "FOLLOW" ? l.followUp : l.status !== "ACTIVE" && l.status !== "LOST",
  );

  return (
    <div className="space-y-4">
      <PageHeader
        icon="team"
        title="Prospects et partenariats"
        description="Les 7 étapes, de la piste au partenaire actif. Un partenariat compte pour le commercial quand il devient actif, une seule fois."
        actions={
          <Link href="/admin/crm" className={buttonGhost}>
            {t("Suivi CRM")}
          </Link>
        }
      />
      {(loadError || error) && <ErrorNote message={loadError ?? error} />}
      {!data ? (
        <Loading />
      ) : (
        <>
          <Card title="Résultats des commerciaux">
            {data.scoreboard.length === 0 ? (
              <p className="text-sm text-stone-500">{t("Aucun partenariat actif pour l'instant.")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-stone-500">
                    <th className="py-1">{t("Commercial")}</th>
                    <th>{t("Exclusifs ce mois")}</th>
                    <th>{t("BtoB cette semaine")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.scoreboard.map((r) => (
                    <tr key={r.commercial} className="border-t border-stone-100">
                      <td className="py-1 font-medium">{r.commercial}</td>
                      <td className={r.exclusiveMonth >= r.exclusiveTarget ? "text-emerald-700" : ""}>
                        {r.exclusiveMonth} / {r.exclusiveTarget}
                      </td>
                      <td className={r.btobWeek >= r.btobTarget ? "text-emerald-700" : ""}>
                        {r.btobWeek} / {r.btobTarget}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Nouveau prospect">{form(null)}</Card>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["OPEN", "En cours"],
                ["FOLLOW", "À relancer"],
                ["ACTIVE", "Partenaires actifs"],
                ["ALL", "Tous"],
              ] as const
            ).map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)} className={filter === k ? button : buttonGhost}>
                {t(l)}
                {k === "FOLLOW" ? ` (${data.leads.filter((x) => x.followUp).length})` : ""}
              </button>
            ))}
          </div>
          {leads.length === 0 ? (
            <Empty>{t("Aucun prospect ici.")}</Empty>
          ) : (
            <ul className="space-y-2">
              {leads.map((l) => (
                <li key={l.id} className="rounded-xl border border-stone-200 bg-white p-3 text-sm">
                  {editing === l.id ? (
                    form(l)
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold">
                          {l.name} <span className="font-normal text-stone-500">· {t(KIND[l.kind])}{l.area ? ` · ${l.area}` : ""}</span>
                        </p>
                        <p className="text-stone-600">
                          {t(STATUS[l.status])}
                          {l.partnership ? ` · ${t(PARTNERSHIP[l.partnership])}` : ""}
                          {l.commercial ? ` · ${l.commercial}` : ""}
                          {l.contact || l.phone ? ` · ${[l.contact, l.phone].filter(Boolean).join(" ")}` : ""}
                        </p>
                        <p className={l.followUp ? "font-medium text-amber-800" : "text-stone-500"}>
                          {t("Dernière action le {date}", { date: date(l.lastActionAt) })}
                          {l.followUp ? ` · ${t("à relancer")}` : ""}
                          {l.nextAction ? ` · ${t("Prochaine action : {action}", { action: l.nextAction })}` : ""}
                        </p>
                        {l.note && <p className="mt-1 whitespace-pre-line text-stone-600">{l.note}</p>}
                      </div>
                      <button onClick={() => setEditing(l.id)} className={buttonGhost}>
                        {t("Modifier")}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
