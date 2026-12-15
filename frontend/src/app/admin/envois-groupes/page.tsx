"use client";

import { useEffect, useMemo, useState } from "react";
import { askConfirm } from "@/components/AlertDialog";
import { fcfa } from "@/lib/api";
import { adminFetch, roleOf, useStaff } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonDanger, buttonGhost, Card, Empty, ErrorNote, input, Loading, PageHeader, Tabs } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Envois groupés WhatsApp par Bird : un groupe (clients, restaurants, boutiques, livreurs indépendants…), un modèle
// approuvé par Meta, ses variables, une heure. L'équipe prépare un brouillon ; seul le directeur valide en tapant OK.
// Les envois partent ensuite par petits paquets, sans dépasser la limite de WhatsApp sur 24 h. STOP = plus d'envoi.

type Spec = { kind: "fixed" | "name"; value: string };
type Template = { slug: string; name: string; category: string; language: string; text: string; variables: string[]; buttons: string[]; costPerMessage: number };
type Counts = Partial<Record<"PENDING" | "SENDING" | "SENT" | "FAILED" | "SKIPPED" | "UNKNOWN", number>>;
type Broadcast = {
  id: string;
  name: string;
  templateSlug: string;
  category: string | null;
  preview: string | null;
  audience: string;
  audienceLabel: string;
  status: "DRAFT" | "APPROVED" | "SENDING" | "SENT" | "CANCELED";
  scheduledAt: string | null;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  total: number;
  counts: Counts;
  cost: number;
};
type Detail = Broadcast & { example: string | null; recipients: { id: string; phone: string; name: string | null; status: string; error: string | null; sentAt: string | null }[] };
type Overview = {
  config: { ready: boolean; templates: boolean; mode: string; hasTestNumbers: boolean; dailyLimit: number; sentLast24h: number; optOuts: number };
  audiences: { id: string; label: string }[];
  items: Broadcast[];
};

const STATUS: Record<Broadcast["status"], { label: string; tone: string }> = {
  DRAFT: { label: "Brouillon, à valider", tone: "bg-amber-100 text-amber-900" },
  APPROVED: { label: "Validé, en attente", tone: "bg-sky-100 text-sky-900" },
  SENDING: { label: "En cours d'envoi", tone: "bg-sky-100 text-sky-900" },
  SENT: { label: "Terminé", tone: "bg-emerald-100 text-emerald-900" },
  CANCELED: { label: "Annulé", tone: "bg-stone-200 text-stone-700" },
};
// UNKNOWN : envoi interrompu, message peut-être parti, jamais renvoyé (audit du 15 décembre 2026).
const RECIPIENT: Record<string, string> = { PENDING: "En attente", SENDING: "En cours", SENT: "Envoyé", FAILED: "Échec", SKIPPED: "Sauté", UNKNOWN: "Inconnu" };

// Heure de Lomé (UTC+0), quelle que soit l'heure de l'ordinateur.
const lome = (iso: string) => new Date(iso).toLocaleString("fr-FR", { timeZone: "Africa/Lome", dateStyle: "short", timeStyle: "short" });
const render = (text: string, values: Record<string, string>) => text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k: string) => values[k] || m);

function NewBroadcast({ overview, onCreated }: { overview: Overview; onCreated: () => void }) {
  const t = useT();
  const action = useAction();
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [tplError, setTplError] = useState<string | null>(null);
  const [audience, setAudience] = useState(overview.audiences[0]?.id ?? "CUSTOMERS");
  const [list, setList] = useState("");
  const [slug, setSlug] = useState("");
  const [params, setParams] = useState<Record<string, Spec>>({});
  const [name, setName] = useState("");
  const [when, setWhen] = useState("");
  const [size, setSize] = useState<{ count: number; optedOut: number; invalidCount: number } | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<Template[]>("/broadcasts/templates").then(setTemplates, (e: Error) => setTplError(e.message));
  }, []);

  // Taille du groupe, relue quand il change (la liste collée, après une petite pause).
  useEffect(() => {
    const id = setTimeout(
      () => {
        adminFetch<{ count: number; optedOut: number; invalidCount: number }>("/broadcasts/audience", { method: "POST", body: { audience, list } }).then(setSize, () => setSize(null));
      },
      audience === "LIST" ? 600 : 0,
    );
    return () => clearTimeout(id);
  }, [audience, list]);

  const tpl = templates?.find((x) => x.slug === slug) ?? null;
  const pick = (s: string) => {
    setSlug(s);
    const next = templates?.find((x) => x.slug === s);
    setParams(Object.fromEntries((next?.variables ?? []).map((v) => [v, { kind: /nom|name|prenom|prénom/i.test(v) ? "name" : "fixed", value: "" }])));
  };
  const example = useMemo(() => {
    if (!tpl) return "";
    const values = Object.fromEntries(Object.entries(params).map(([k, p]) => [k, p.kind === "name" ? `[${t("nom")}]` : p.value]));
    return render(tpl.text, values);
  }, [tpl, params, t]);
  const reach = size ? Math.max(0, size.count - size.optedOut) : 0;

  const submit = () =>
    action.run(async () => {
      const res = await adminFetch<{ id: string; total: number; cost: number }>("/broadcasts", {
        method: "POST",
        body: {
          name,
          templateSlug: slug,
          language: tpl?.language ?? "fr",
          category: tpl?.category ?? null,
          preview: tpl?.text ?? null,
          params,
          audience,
          list: audience === "LIST" ? list : undefined,
          // Heure de Lomé = UTC : la valeur saisie est lue telle quelle.
          scheduledAt: when ? `${when}:00Z` : null,
        },
      });
      setCreated(t("Brouillon prêt : {n} destinataires, environ {cost}. Rien n'est parti.", { n: res.total, cost: fcfa(res.cost) }));
      setName("");
      onCreated();
    });

  return (
    <Card title="Préparer un envoi">
      <div className="space-y-4">
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          {t("Un envoi = un groupe et un message adapté à ce groupe. Rien ne part avant la validation du directeur.")}
        </p>
        <ErrorNote message={action.error} />
        {created && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{created}</p>}

        <label className="block space-y-1">
          <span className="text-sm font-medium">{t("Groupe")}</span>
          <select className={input} value={audience} onChange={(e) => setAudience(e.target.value)}>
            {overview.audiences.map((a) => (
              <option key={a.id} value={a.id}>
                {t(a.label)}
              </option>
            ))}
          </select>
          {size && (
            <span className="block text-xs text-stone-600">
              {t("{n} numéros dans ce groupe, dont {stop} qui ont demandé STOP.", { n: size.count, stop: size.optedOut })}
              {size.invalidCount > 0 && ` ${t("{n} lignes illisibles ignorées.", { n: size.invalidCount })}`}
            </span>
          )}
        </label>
        {audience === "LIST" && (
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t("Numéros (un par ligne, nom facultatif après une virgule)")}</span>
            <textarea className={`${input} h-32 font-mono`} value={list} onChange={(e) => setList(e.target.value)} placeholder={"90 12 34 56, Ama\n70 11 22 33"} />
          </label>
        )}

        <label className="block space-y-1">
          <span className="text-sm font-medium">{t("Modèle WhatsApp approuvé par Meta")}</span>
          {tplError ? (
            <ErrorNote message={tplError} />
          ) : !templates ? (
            <Loading />
          ) : templates.length === 0 ? (
            <p className="text-sm text-stone-600">{t("Aucun modèle approuvé dans Bird. Il faut d'abord en faire valider un par Meta.")}</p>
          ) : (
            <select className={input} value={slug} onChange={(e) => pick(e.target.value)}>
              <option value="">{t("Choisir…")}</option>
              {templates.map((x) => (
                <option key={x.slug} value={x.slug}>
                  {x.name} · {x.category}
                </option>
              ))}
            </select>
          )}
        </label>

        {tpl && (
          <div className="space-y-3 rounded-xl bg-stone-50 p-3">
            {Object.entries(params).map(([key, p]) => (
              <div key={key} className="grid gap-2 sm:grid-cols-[8rem_12rem_1fr] sm:items-center">
                <span className="font-mono text-sm">{`{{${key}}}`}</span>
                <select className={input} value={p.kind} onChange={(e) => setParams({ ...params, [key]: { ...p, kind: e.target.value as Spec["kind"] } })}>
                  <option value="fixed">{t("Texte fixe")}</option>
                  <option value="name">{t("Nom du destinataire")}</option>
                </select>
                <input
                  className={input}
                  value={p.value}
                  placeholder={p.kind === "name" ? t("Texte si le nom manque (ex. cher client)") : t("Texte pour tout le monde")}
                  onChange={(e) => setParams({ ...params, [key]: { ...p, value: e.target.value } })}
                />
              </div>
            ))}
            <div>
              <p className="text-xs font-medium text-stone-600">{t("Aperçu")}</p>
              <p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm shadow-sm">{example}</p>
              {tpl.buttons.length > 0 && <p className="mt-1 text-xs text-stone-600">{tpl.buttons.join(" · ")}</p>}
            </div>
            <p className="text-sm">
              {t("Coût estimé : {cost} pour {n} messages ({unit} par message, catégorie {cat}).", {
                cost: fcfa(Math.ceil(reach * tpl.costPerMessage)),
                n: reach,
                unit: `${tpl.costPerMessage.toLocaleString("fr-FR")} F`,
                cat: tpl.category,
              })}
            </p>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t("Nom de l'envoi")}</span>
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("ex. Boutiques : forfait marchand")} />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t("Date et heure (heure de Lomé, vide = dès la validation)")}</span>
            <input type="datetime-local" className={input} value={when} onChange={(e) => setWhen(e.target.value)} />
          </label>
        </div>
        {reach > overview.config.dailyLimit && (
          <p className="text-sm text-amber-800">
            {t("WhatsApp limite à {max} personnes par 24 h : l'envoi s'étalera sur plusieurs jours.", { max: overview.config.dailyLimit })}
          </p>
        )}
        <button className={button} disabled={!tpl || !name.trim() || reach === 0} onClick={submit}>
          {t("Préparer le brouillon")}
        </button>
      </div>
    </Card>
  );
}

function BroadcastCard({ b, director, hasTestNumbers, onChanged }: { b: Broadcast; director: boolean; hasTestNumbers: boolean; onChanged: () => void }) {
  const t = useT();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [testPhone, setTestPhone] = useState("");
  const [ok, setOk] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const s = STATUS[b.status];
  const sent = b.counts.SENT ?? 0;
  const failed = b.counts.FAILED ?? 0;
  const skipped = b.counts.SKIPPED ?? 0;
  const unknown = b.counts.UNKNOWN ?? 0;

  const toggle = async () => {
    if (!open) await action.run(async () => setDetail(await adminFetch<Detail>(`/broadcasts/${b.id}`)));
    setOpen(!open);
  };

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.tone}`}>{t(s.label)}</span>
        <span className="font-semibold">{b.name}</span>
        <span className="text-sm text-stone-600">
          {t(b.audienceLabel)} · {b.templateSlug}
        </span>
      </div>
      <p className="text-sm text-stone-600">
        {t("{sent} envoyés sur {total}", { sent, total: b.total })}
        {failed > 0 && ` · ${t("{n} échecs", { n: failed })}`}
        {skipped > 0 && ` · ${t("{n} sautés", { n: skipped })}`}
        {unknown > 0 && ` · ${t("{n} à l'état inconnu (peut-être reçus)", { n: unknown })}`}
        {` · ${t("environ {cost}", { cost: fcfa(b.cost) })}`}
        {b.scheduledAt && ` · ${t("prévu le {d}", { d: lome(b.scheduledAt) })}`}
        {` · ${t("préparé par {who}", { who: b.createdBy })}`}
        {b.approvedBy && b.approvedAt && ` · ${t("validé par {who} le {d}", { who: b.approvedBy, d: lome(b.approvedAt) })}`}
      </p>
      <ErrorNote message={action.error} />
      {note && <p className="text-sm text-emerald-800">{note}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className={buttonGhost} onClick={toggle}>
          {open ? t("Masquer") : t("Détails")}
        </button>
        {b.status === "DRAFT" && hasTestNumbers && (
          <>
            <input className={`${input} w-40`} value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder={t("Numéro d'essai")} />
            <button
              className={buttonGhost}
              onClick={() =>
                action.run(async () => {
                  await adminFetch(`/broadcasts/${b.id}/test`, { method: "POST", body: { phone: testPhone } });
                  setNote(t("Essai envoyé."));
                })
              }
            >
              {t("Envoyer un essai")}
            </button>
          </>
        )}
        {b.status === "DRAFT" && director && (
          <>
            <input className={`${input} w-24`} value={ok} onChange={(e) => setOk(e.target.value)} placeholder={t("Tapez OK")} />
            <button
              className={button}
              disabled={ok.trim().toUpperCase() !== "OK"}
              onClick={() =>
                action.run(async () => {
                  await adminFetch(`/broadcasts/${b.id}/approve`, { method: "POST", body: { confirm: ok } });
                  onChanged();
                })
              }
            >
              {t("Valider et envoyer")}
            </button>
          </>
        )}
        {b.status === "DRAFT" && !director && <span className="text-sm text-stone-600">{t("En attente de la validation du directeur.")}</span>}
        {(b.status === "APPROVED" || b.status === "SENDING") && (
          <button
            className={buttonDanger}
            onClick={async () =>
              (await askConfirm(t("Arrêter cet envoi ? Les messages pas encore partis ne partiront pas."), t("Arrêter"), { destructive: true })) &&
              action.run(async () => {
                await adminFetch(`/broadcasts/${b.id}/cancel`, { method: "POST" });
                onChanged();
              })
            }
          >
            {t("Arrêter l'envoi")}
          </button>
        )}
        {(b.status === "DRAFT" || b.status === "CANCELED") && (
          <button
            className={`${buttonGhost} text-red-700`}
            onClick={async () =>
              (await askConfirm(t("Supprimer cet envoi ?"), t("Supprimer"), { destructive: true })) &&
              action.run(async () => {
                await adminFetch(`/broadcasts/${b.id}`, { method: "DELETE" });
                onChanged();
              })
            }
          >
            {t("Supprimer")}
          </button>
        )}
      </div>
      {open && detail && (
        <div className="space-y-2 rounded-xl bg-stone-50 p-3">
          {detail.example && <p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm shadow-sm">{detail.example}</p>}
          <ul className="max-h-80 divide-y divide-stone-200 overflow-y-auto text-sm">
            {detail.recipients.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-2 py-1">
                <span className="font-mono">{r.phone}</span>
                {r.name && <span>{r.name}</span>}
                <span className="text-stone-600">{t(RECIPIENT[r.status] ?? r.status)}</span>
                {r.error && <span className="text-red-700">{r.error}</span>}
              </li>
            ))}
          </ul>
          {detail.total > detail.recipients.length && <p className="text-xs text-stone-500">{t("{n} premiers sur {total}", { n: detail.recipients.length, total: detail.total })}</p>}
        </div>
      )}
    </li>
  );
}

function OptOuts({ onChanged }: { onChanged: () => void }) {
  const t = useT();
  const { data, error, reload } = useAdmin<{ phone: string; reason: string | null; source?: string; createdAt: string }[]>("/broadcasts/optouts");
  const action = useAction();
  // Retrait : directeur seul, jamais un STOP écrit par la personne (audit du 15 décembre 2026).
  const director = roleOf(useStaff()) === "DIRECTOR";
  const [phone, setPhone] = useState("");
  return (
    <Card title="Liste STOP">
      <div className="space-y-3">
        <p className="text-sm text-stone-600">{t("Ces numéros ne reçoivent plus d'envois groupés. Ils s'ajoutent seuls quand quelqu'un écrit STOP ou touche « Ne plus recevoir ».")}</p>
        <ErrorNote message={action.error ?? error} />
        <div className="flex flex-wrap gap-2">
          <input className={`${input} w-48`} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="90 12 34 56" />
          <button
            className={buttonGhost}
            onClick={() =>
              action.run(async () => {
                await adminFetch("/broadcasts/optouts", { method: "POST", body: { phone } });
                setPhone("");
                await reload();
                onChanged();
              })
            }
          >
            {t("Ajouter")}
          </button>
        </div>
        {!data ? (
          <Loading />
        ) : data.length === 0 ? (
          <Empty>{t("Personne n'a demandé STOP.")}</Empty>
        ) : (
          <ul className="divide-y divide-stone-200 text-sm">
            {data.map((o) => (
              <li key={o.phone} className="flex flex-wrap items-center gap-2 py-1">
                <span className="font-mono">{o.phone}</span>
                <span className="text-stone-600">{o.reason}</span>
                <span className="text-stone-500">{lome(o.createdAt)}</span>
                {o.source === "INBOUND" && <span className="ml-auto text-xs text-stone-500">{t("STOP demandé par la personne")}</span>}
                {director && o.source !== "INBOUND" && (
                <button
                  className={`${buttonGhost} ml-auto`}
                  onClick={async () =>
                    (await askConfirm(t("Retirer ce numéro de la liste STOP ? Il recevra de nouveau les envois groupés."), t("Retirer"))) &&
                    action.run(async () => {
                      await adminFetch(`/broadcasts/optouts/${encodeURIComponent(o.phone)}`, { method: "DELETE" });
                      await reload();
                      onChanged();
                    })
                  }
                >
                  {t("Retirer")}
                </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export default function BroadcastsPage() {
  const t = useT();
  const { data, error, reload } = useAdmin<Overview>("/broadcasts");
  const director = roleOf(useStaff()) === "DIRECTOR";
  const [tab, setTab] = useState<"list" | "new" | "stop">("list");
  const c = data?.config;
  return (
    <div className="space-y-4">
      <PageHeader
        icon="send"
        title="Envois groupés WhatsApp"
        count={data?.items.length}
        description="Un message par groupe (clients, restaurants, boutiques, livreurs…), envoyé par Bird depuis le +228 78 27 87 44 avec un modèle approuvé par Meta. Rien ne part sans la validation du directeur."
      />
      <ErrorNote message={error} />
      {!data || !c ? (
        <Loading />
      ) : (
        <>
          <div className={`rounded-xl p-3 text-sm ${c.ready ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
            {c.ready ? t("Bird est prêt à envoyer.") : t("Bird n'est pas prêt : clé, numéro d'envoi ou robot coupé (BIRD_BOT).")}
            {c.mode === "test" && ` ${t("Mode test : seuls les numéros d'essai reçoivent.")}`}{" "}
            {t("{sent} sur {max} personnes jointes ces dernières 24 h · {stop} numéros en STOP.", { sent: c.sentLast24h, max: c.dailyLimit, stop: c.optOuts })}
          </div>
          <Tabs
            tabs={[
              { value: "list", label: "Envois", count: data.items.length },
              { value: "new", label: "Nouvel envoi" },
              { value: "stop", label: "Liste STOP", count: c.optOuts },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === "new" && (
            <NewBroadcast
              overview={data}
              onCreated={async () => {
                await reload();
              }}
            />
          )}
          {tab === "stop" && <OptOuts onChanged={reload} />}
          {tab === "list" && (
            <Card title="Envois">
              {data.items.length === 0 ? (
                <Empty>{t("Aucun envoi pour l'instant. Commencez par « Nouvel envoi ».")}</Empty>
              ) : (
                <ul className="divide-y divide-stone-200">
                  {data.items.map((b) => (
                    <BroadcastCard key={b.id} b={b} director={director} hasTestNumbers={c.hasTestNumbers} onChanged={reload} />
                  ))}
                </ul>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
