"use client";

import { useState } from "react";
import { fcfa } from "@/lib/api";
import { adminFetch, formatTime } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, Card, DirectorEdits, Empty, ErrorNote, input, Loading, PageHeader } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

type ApiPartner = {
  id: string;
  name: string;
  keyPrefix: string;
  webhookUrl: string | null;
  offerUrl: string | null;
  priorityWindowSec: number;
  offerAfterSec: number;
  sharePercent: number;
  active: boolean;
  createdAt: string;
};
type Secrets = { name: string; apiKey: string; webhookSecret: string };

// Partenaires par API (Asigame Live, Viewzo…) : src/partnerApi.ts côté serveur. La clé zdk_… et le secret whsec_…
// ne sont montrés qu'une fois, à la création ou au renouvellement : Zedeka ne garde que l'empreinte de la clé.
export default function ApiPartnersPage() {
  const list = useAdmin<ApiPartner[]>("/api-partners");
  const action = useAction();
  const t = useT();
  const [name, setName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [offerUrl, setOfferUrl] = useState("");
  const [secrets, setSecrets] = useState<Secrets | null>(null);

  const create = () =>
    action.run(async () => {
      const p = await adminFetch<ApiPartner & { apiKey: string; webhookSecret: string }>("/api-partners", {
        method: "POST",
        body: { name: name.trim(), webhookUrl: webhookUrl.trim() || null, offerUrl: offerUrl.trim() || null },
      });
      setSecrets({ name: p.name, apiKey: p.apiKey, webhookSecret: p.webhookSecret });
      setName("");
      setWebhookUrl("");
      setOfferUrl("");
      await list.reload();
    });

  const rotate = (p: ApiPartner) =>
    action.run(async () => {
      if (!window.confirm(t("Créer une nouvelle clé pour {name} ? L'ancienne clé et l'ancien secret cessent de marcher.", { name: p.name }))) return;
      const s = await adminFetch<{ apiKey: string; webhookSecret: string }>(`/api-partners/${p.id}/rotate`, { method: "POST" });
      setSecrets({ name: p.name, ...s });
      await list.reload();
    });

  const toggle = (p: ApiPartner) =>
    action.run(async () => {
      await adminFetch(`/api-partners/${p.id}`, { method: "PATCH", body: { active: !p.active } });
      await list.reload();
    });

  return (
    <div className="space-y-4">
      <PageHeader
        icon="globe"
        title="Partenaires API"
        description="Applications qui confient leurs livraisons à Zedeka (Viewzo, Asigame Live). La clé et le secret ne s'affichent qu'une fois."
      />
      <DirectorEdits>
        {secrets && (
          <Card title={t("Clé de {name}", { name: secrets.name })}>
            <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {t("Copiez ces deux valeurs maintenant dans les réglages du serveur du partenaire. Elles ne seront plus affichées.")}
            </p>
            <Secret label="ZEDEKA_API_KEY" value={secrets.apiKey} />
            <Secret label="ZEDEKA_WEBHOOK_SECRET" value={secrets.webhookSecret} />
            <Secret label="ZEDEKA_API_URL" value={`${window.location.origin}/api/partenaires/v1`} />
            <button onClick={() => setSecrets(null)} className={`${buttonGhost} mt-2`}>
              {t("C'est copié, masquer")}
            </button>
          </Card>
        )}

        <Card title="Nouveau partenaire">
          <div className="space-y-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Nom (par exemple Viewzo)")} className={input} />
            <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder={t("Adresse webhook des statuts (https://…)")} className={input} inputMode="url" />
            <input value={offerUrl} onChange={(e) => setOfferUrl(e.target.value)} placeholder={t("Adresse des courses proposées (facultatif)")} className={input} inputMode="url" />
            <button onClick={create} disabled={name.trim().length < 2} className={button}>
              {t("Créer et afficher la clé")}
            </button>
          </div>
        </Card>

        <ErrorNote message={action.error ?? list.error} />
        {!list.data ? (
          <Loading />
        ) : list.data.length === 0 ? (
          <Empty>{t("Aucun partenaire API.")}</Empty>
        ) : (
          <ul className="space-y-2">
            {list.data.map((p) => (
              <li key={p.id} className="rounded-xl bg-surface p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {p.name} {!p.active && <span className="text-sm font-normal text-stone-500">{t("(suspendu)")}</span>}
                    </p>
                    <p className="text-sm text-stone-500">
                      {p.keyPrefix}… · {t("créé le {date}", { date: formatTime(p.createdAt) })}
                    </p>
                    <p className="break-all text-sm text-stone-500">{t("Webhook : {url}", { url: p.webhookUrl ?? "—" })}</p>
                    {p.offerUrl && <p className="break-all text-sm text-stone-500">{t("Courses proposées : {url}", { url: p.offerUrl })}</p>}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => rotate(p)} className={buttonGhost}>
                      {t("Nouvelle clé")}
                    </button>
                    <button onClick={() => toggle(p)} className={buttonGhost}>
                      {p.active ? t("Suspendre") : t("Réactiver")}
                    </button>
                  </div>
                </div>
                <Statement partnerId={p.id} />
              </li>
            ))}
          </ul>
        )}
      </DirectorEdits>
    </div>
  );
}

type StatementLine = { code: string; ref: string | null; deliveredAt: string | null; codAmount: number; collected: number; codOwed: number; feesBilled: number; net: number };
type StatementData = {
  month: string;
  lines: StatementLine[];
  totals: { orders: number; codAmount: number; collected: number; codOwed: number; feesBilled: number; net: number };
};

// Relevé du mois (API 1, audit du 15 décembre 2026) : articles encaissés par nos livreurs à reverser au partenaire,
// livraisons payées par ses marchands à lui facturer. Rien n'est versé automatiquement.
function Statement({ partnerId }: { partnerId: string }) {
  const t = useT();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-3 text-sm" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-stone-600">{t("Relevé du mois (commandes du partenaire livrées par Zedeka)")}</summary>
      <div className="mt-2 space-y-2">
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t("Mois")} className={`${input} w-44`} />
        {open && /^\d{4}-\d{2}$/.test(month) && <StatementBody key={month} partnerId={partnerId} month={month} />}
      </div>
    </details>
  );
}

function StatementBody({ partnerId, month }: { partnerId: string; month: string }) {
  const t = useT();
  const data = useAdmin<StatementData>(`/api-partners/${partnerId}/statement?month=${month}`);
  if (!data.data) return data.error ? <ErrorNote message={data.error} /> : <Loading />;
  const { totals, lines } = data.data;
  return (
    <>
      <p>
        {t("{n} commande(s) livrée(s) · articles encaissés à reverser {cod} · livraisons à facturer {fees}", {
          n: totals.orders,
          cod: fcfa(totals.codOwed),
          fees: fcfa(totals.feesBilled),
        })}
      </p>
      <p className="font-semibold">
        {totals.net >= 0 ? t("Zedeka doit au partenaire : {amount}", { amount: fcfa(totals.net) }) : t("Le partenaire doit à Zedeka : {amount}", { amount: fcfa(-totals.net) })}
      </p>
      {lines.length > 0 && (
        <ul className="divide-y divide-stone-100">
          {lines.map((l) => (
            <li key={l.code} className="flex flex-wrap justify-between gap-2 py-1">
              <span>
                {l.code}
                {l.ref ? ` · ${l.ref}` : ""}
                {l.deliveredAt ? ` · ${formatTime(l.deliveredAt)}` : ""}
              </span>
              <span>{t("articles {cod} · livraison {fee}", { cod: fcfa(l.codOwed), fee: fcfa(l.feesBilled) })}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-2">
      <p className="text-xs font-medium text-stone-500">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-stone-100 px-2 py-1 text-sm">{value}</code>
        <button
          onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}
          className={buttonGhost}
        >
          {copied ? t("Copié") : t("Copier")}
        </button>
      </div>
    </div>
  );
}
