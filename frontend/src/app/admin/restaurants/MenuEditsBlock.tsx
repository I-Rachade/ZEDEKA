"use client";

// i18n-ignore-file : outil interne de l'équipe (liens d'édition des plats), en français seulement.

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/admin";
import { button, buttonGhost, Card, input } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Fiche d'un restaurant : liens d'édition des plats pour un opérateur ou une secrétaire sans accès au back-office
// (backend/src/menuEdits.ts), et revue de ses changements (avant / après) avant de les appliquer à la carte en ligne.

type Link = { id: string; name: string; url: string; createdBy: string; createdAt: string; endedAt: string | null; drafts: number; submitted: number; applied: number };
type Fields = { name: string; description: string | null; imageUrl: string | null; imageUrls: string[] };
type Change = "name" | "description" | "imageUrl" | "imageUrls";
type Edit = { id: string; operator: string; submittedAt: string; note: string | null; before: Fields & { id: string; price: number }; after: Fields; changes: Change[] };

const date = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });

export default function MenuEditsBlock({ restaurantId, restaurantName, onApplied }: { restaurantId: string; restaurantName: string; onApplied: () => Promise<void> }) {
  const links = useAdmin<Link[]>(`/restaurants/${restaurantId}/menu-edit-links`);
  const edits = useAdmin<Edit[]>(`/restaurants/${restaurantId}/menu-edits`);
  const action = useAction();
  const [copied, setCopied] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);

  // Toutes les propositions cochées par défaut.
  useEffect(() => {
    setSelected(new Set((edits.data ?? []).map((e) => e.id)));
  }, [edits.data]);

  const reloadAll = async () => {
    await Promise.all([links.reload(), edits.reload()]);
  };
  const copy = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(url);
  };
  const decide = async (kind: "apply" | "reject") => {
    const ids = [...selected];
    if (!ids.length) return;
    setDone(null);
    const ok = await action.run(async () => {
      const res = await adminFetch<{ applied?: number; rejected?: number }>(`/restaurants/${restaurantId}/menu-edits/${kind}`, { method: "POST", body: { ids } });
      setDone(kind === "apply" ? `${res.applied ?? 0} plat(s) mis à jour en ligne.` : `${res.rejected ?? 0} changement(s) refusé(s), renvoyé(s) à l'opérateur.`);
    });
    if (ok) {
      await reloadAll();
      if (kind === "apply") await onApplied();
    }
  };

  const pending = edits.data ?? [];
  const active = (links.data ?? []).filter((l) => !l.endedAt);
  const ended = (links.data ?? []).filter((l) => l.endedAt);

  return (
    <>
      <Card title="Édition des plats par un opérateur" icon="edit">
        <p className="mb-3 text-sm text-stone-600">
          Créez un lien pour un opérateur ou une secrétaire : sans accès au back-office, il change les photos, noms et descriptions des plats. Rien n&apos;est en ligne tant
          que vous n&apos;avez pas appuyé sur « Appliquer » ci-dessous.
        </p>
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const el = e.currentTarget;
            const name = String(new FormData(el).get("name") ?? "").trim();
            const ok = await action.run(async () => {
              const link = await adminFetch<{ url: string }>(`/restaurants/${restaurantId}/menu-edit-links`, { method: "POST", body: { name } });
              await copy(link.url);
            });
            if (ok) {
              el.reset();
              await links.reload();
            }
          }}
        >
          <input name="name" required minLength={2} maxLength={60} placeholder="Nom de l'opérateur (ex. Emefa)" aria-label="Nom de l'opérateur" className={`${input} min-w-48 flex-1`} />
          <button className={button}>Créer le lien</button>
        </form>
        {action.error && <p className="mb-2 text-sm text-red-700">{action.error}</p>}
        {active.length > 0 && (
          <ul className="space-y-2 text-sm">
            {active.map((l) => (
              <li key={l.id} className="rounded-lg bg-stone-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{l.name}</p>
                  <p className="text-xs text-stone-500">
                    {l.drafts} brouillon(s) · {l.submitted} à valider · {l.applied} appliqué(s)
                  </p>
                </div>
                <p className="mt-1 break-all text-stone-600">{l.url}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={buttonGhost} onClick={() => void copy(l.url)}>
                    {copied === l.url ? "Lien copié" : "Copier le lien"}
                  </button>
                  <a
                    className={buttonGhost}
                    target="_blank"
                    rel="noreferrer"
                    href={`https://wa.me/?text=${encodeURIComponent(`Bonjour ${l.name}, voici le lien pour modifier les photos et descriptions des plats de ${restaurantName} sur Zedeka : ${l.url}`)}`}
                  >
                    Envoyer sur WhatsApp
                  </a>
                  <a className={buttonGhost} target="_blank" rel="noreferrer" href={l.url}>
                    Ouvrir
                  </a>
                  <button
                    type="button"
                    className={`${buttonGhost} text-red-700`}
                    onClick={async () => {
                      if (await action.run(() => adminFetch(`/menu-edit-links/${l.id}/end`, { method: "POST" }))) await links.reload();
                    }}
                  >
                    Terminer le lien
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {ended.length > 0 && <p className="mt-2 text-xs text-stone-500">Liens terminés : {ended.map((l) => l.name).join(", ")}</p>}
      </Card>

      <Card title={`Changements des plats à valider (${pending.length})`} icon="check">
        {done && <p className="mb-2 text-sm text-emerald-700">{done}</p>}
        {!pending.length ? (
          <p className="text-sm text-stone-500">Aucun changement envoyé par un opérateur pour le moment.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.size === pending.length}
                  onChange={(e) => setSelected(new Set(e.target.checked ? pending.map((p) => p.id) : []))}
                />
                Tout cocher
              </label>
              <span className="text-stone-500">{selected.size} coché(s)</span>
            </div>
            {pending.map((p) => (
              <EditRow
                key={p.id}
                edit={p}
                checked={selected.has(p.id)}
                onToggle={(on) =>
                  setSelected((s) => {
                    const next = new Set(s);
                    if (on) next.add(p.id);
                    else next.delete(p.id);
                    return next;
                  })
                }
              />
            ))}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={!selected.size} onClick={() => void decide("apply")}>
                Appliquer ({selected.size})
              </button>
              <button type="button" className={`${buttonGhost} text-red-700`} disabled={!selected.size} onClick={() => void decide("reject")}>
                Refuser ({selected.size})
              </button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}

function Photo({ url }: { url: string | null }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- photo du plat
    <img src={url} alt="" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
  ) : (
    <div className="grid h-20 w-20 shrink-0 place-items-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-[11px] text-stone-400">Sans photo</div>
  );
}

function Side({ title, fields, changes, tone }: { title: string; fields: Fields; changes: Change[]; tone: string }) {
  const mark = (c: Change) => (changes.includes(c) ? `rounded px-1 ${tone}` : "");
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{title}</p>
      <div className={`inline-block ${changes.includes("imageUrl") ? `rounded-lg p-0.5 ${tone}` : ""}`}>
        <Photo url={fields.imageUrl} />
      </div>
      <p className={`font-medium ${mark("name")}`}>{fields.name}</p>
      <p className={`text-sm text-stone-600 ${mark("description")}`}>{fields.description || <em className="text-stone-400">Pas de description</em>}</p>
      {fields.imageUrls.length > 0 && (
        <div className={`flex flex-wrap gap-1 ${changes.includes("imageUrls") ? `rounded p-0.5 ${tone}` : ""}`}>
          {fields.imageUrls.map((u) => (
            // eslint-disable-next-line @next/next/no-img-element -- photo du plat
            <img key={u} src={u} alt="" className="h-10 w-10 rounded object-cover" />
          ))}
        </div>
      )}
      {!fields.imageUrls.length && changes.includes("imageUrls") && <p className={`text-xs ${tone}`}>Aucune photo en plus</p>}
    </div>
  );
}

function EditRow({ edit, checked, onToggle }: { edit: Edit; checked: boolean; onToggle: (on: boolean) => void }) {
  return (
    <div className={`rounded-lg border p-3 ${checked ? "border-emerald-300 bg-emerald-50/40" : "border-stone-200"}`}>
      <label className="mb-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
        <span className="font-semibold">{edit.before.name}</span>
        <span className="text-stone-500">
          · par {edit.operator}, {date(edit.submittedAt)}
        </span>
      </label>
      {edit.note && <p className="mb-2 rounded bg-amber-50 p-2 text-sm text-amber-900">Mot de l&apos;opérateur : {edit.note}</p>}
      {!edit.changes.length && <p className="mb-2 text-sm text-stone-500">Plus aucun écart avec la carte en ligne.</p>}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Side title="Avant (en ligne)" fields={edit.before} changes={edit.changes} tone="bg-red-50" />
        <Side title="Après" fields={edit.after} changes={edit.changes} tone="bg-emerald-100" />
      </div>
    </div>
  );
}
