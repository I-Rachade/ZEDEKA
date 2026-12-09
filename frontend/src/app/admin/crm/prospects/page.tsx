"use client";

import Link from "next/link";
import { useState } from "react";
import { adminFetch, whatsappLink } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader } from "../../ui";
import { useAction, useAdmin } from "../../useAdmin";
import DailyVisits from "./DailyVisits";
import FieldMap from "./FieldMap";
import FieldMissions from "./FieldMissions";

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
  // Fiche remplie sur le terrain (lien du prospecteur).
  fieldLinkId: string | null;
  category: string | null;
  categoryLabel: string | null;
  latitude: number | null;
  longitude: number | null;
  locationAccuracy: number | null;
  landmark: string | null;
  openingHours: { day: number; open: string; close: string }[] | null;
  interest: "YES" | "LATER" | "NO" | null;
  restaurantId: string | null;
  merchantId: string | null;
  accountCreatedAt: string | null;
};
type FieldLink = { id: string; token: string; name: string; phone: string | null; createdAt: string; endedAt: string | null; leads: number; today: number; accounts: number };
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
const DAY_SHORT = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
const hoursText = (slots: Lead["openingHours"]) =>
  [1, 2, 3, 4, 5, 6, 0]
    .filter((d) => slots?.some((s) => s.day === d))
    .map((d) => `${DAY_SHORT[d]} ${slots!.filter((s) => s.day === d).map((s) => `${s.open}–${s.close}`).join(", ")}`) // i18n-ignore : jours abrégés et heures
    .join(" · ");
const INTEREST = { YES: "Veut être sur Zedeka", LATER: "À rappeler", NO: "Pas intéressé" } as const;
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
          <DailyVisits onLeadChange={() => void reload()} />
          <FieldLinks />
          <FieldMissions />
          <FieldMap />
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
                        {l.fieldLinkId && (
                          <p className="text-stone-600">
                            {[l.categoryLabel && t("Domaine : {x}", { x: l.categoryLabel }), l.interest && t(INTEREST[l.interest]), l.landmark].filter(Boolean).join(" · ")}
                            {l.latitude != null && l.longitude != null && (
                              <>
                                {" · "}
                                <a href={`https://www.google.com/maps?q=${l.latitude},${l.longitude}`} target="_blank" rel="noreferrer" className="text-emerald-700 underline">
                                  {t("Position")}
                                </a>
                                {l.locationAccuracy != null ? ` (${l.locationAccuracy} m)` : ""}
                              </>
                            )}
                          </p>
                        )}
                        {l.fieldLinkId && <p className="text-stone-500">{l.openingHours?.length ? hoursText(l.openingHours) : t("Horaires non relevés")}</p>}
                        {l.restaurantId && (
                          <Link href={`/admin/restaurants/${l.restaurantId}`} className="font-medium text-emerald-700 underline">
                            {t("Compte restaurant créé : ajouter la carte et le rendre visible")}
                          </Link>
                        )}
                        {l.merchantId && (
                          <Link href="/admin/marchands" className="font-medium text-emerald-700 underline">
                            {t("Compte marchand créé")}
                          </Link>
                        )}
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

// Liens de prospection : un par prospecteur. Il l'ouvre sur son téléphone, sans compte, et y remplit les fiches des
// commerces visités (position, horaires…) et crée leur compte. « Terminer » ferme le lien pour de bon.
function FieldLinks() {
  const t = useT();
  const { data, error: loadError, reload } = useAdmin<FieldLink[]>("/crm/field-links");
  const { error, run } = useAction();
  const [copied, setCopied] = useState<string | null>(null);
  const url = (l: FieldLink) => `${typeof window === "undefined" ? "" : window.location.origin}/terrain/${l.token}`;
  const copy = async (l: FieldLink) => {
    await navigator.clipboard?.writeText(url(l)).catch(() => {});
    setCopied(l.id);
  };
  const end = (l: FieldLink) => {
    if (!window.confirm(t("Terminer le lien de {name} ? Il ne s'ouvrira plus. Ses fiches restent dans les prospects.", { name: l.name }))) return;
    void run(async () => {
      await adminFetch(`/crm/field-links/${l.id}/end`, { method: "POST" });
      await reload();
    });
  };
  const open = (data ?? []).filter((l) => !l.endedAt);
  const ended = (data ?? []).filter((l) => l.endedAt);
  return (
    <Card title="Liens des prospecteurs">
      <p className="mb-2 text-sm text-stone-600">
        {t("Chaque prospecteur ouvre son lien sur son téléphone et remplit la fiche de chaque commerce visité : structure, responsable, numéro, domaine, position, horaires. Il peut créer le compte restaurant ou marchand sur place.")}
      </p>
      {(loadError || error) && <ErrorNote message={loadError ?? error} />}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          const ok = await run(async () => {
            await adminFetch("/crm/field-links", { method: "POST", body: { name: String(f.get("name") ?? ""), phone: String(f.get("phone") ?? "") || null } });
            await reload();
          });
          if (ok) form.reset();
        }}
      >
        <input name="name" required minLength={2} maxLength={80} placeholder={t("Nom du prospecteur")} className={`${input} min-w-0 flex-1`} />
        <input name="phone" maxLength={30} placeholder={t("Son numéro (facultatif)")} className={`${input} min-w-0 flex-1`} />
        <button className={button}>{t("Créer un lien")}</button>
      </form>
      {open.length > 0 && (
        <ul className="mt-3 space-y-2">
          {open.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 p-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{l.name}</p>
                <p className="text-stone-500">
                  {t("{n} fiches, dont {today} aujourd'hui · {accounts} comptes créés", { n: l.leads, today: l.today, accounts: l.accounts })}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => copy(l)} className={buttonGhost}>
                  {copied === l.id ? t("Lien copié") : t("Copier le lien")}
                </button>
                {l.phone && (
                  <a href={whatsappLink(l.phone, t("Votre lien de prospection Zedeka : {url}", { url: url(l) }))} target="_blank" rel="noreferrer" className={buttonGhost}>
                    WhatsApp
                  </a>
                )}
                <a href={url(l)} target="_blank" rel="noreferrer" className={buttonGhost}>
                  {t("Ouvrir")}
                </a>
                <button onClick={() => end(l)} className={buttonGhost}>
                  {t("Terminer")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {ended.length > 0 && (
        <p className="mt-3 text-sm text-stone-500">
          {t("Liens terminés : {names}", { names: ended.map((l) => `${l.name} (${l.leads})`).join(", ") })}
        </p>
      )}
    </Card>
  );
}
