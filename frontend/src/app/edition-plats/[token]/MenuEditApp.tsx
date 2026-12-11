"use client";

// i18n-ignore-file : outil interne de l'équipe Zedeka (opérateurs, secrétaires), en français seulement.

import { useCallback, useEffect, useMemo, useState } from "react";
import { card, input, primary, secondary } from "@/app/app/ui";
import { PhotoField } from "@/components/panel/MenuEditor";
import { fcfa } from "@/lib/api";
import { thumbOf } from "@/lib/media";

// Page de l'opérateur ou de la secrétaire, ouverte depuis le lien créé dans l'admin (fiche du restaurant).
// Il voit les plats tels qu'ils sont en ligne et propose ses changements (nom, description, photos) plat par plat.
// Rien ne change pour les clients : il envoie ses changements à l'équipe, qui les applique depuis l'admin.

type Status = "DRAFT" | "SUBMITTED" | "APPLIED" | "REJECTED";
type Proposal = { id: string; name: string; description: string | null; imageUrl: string | null; imageUrls: string[]; note: string | null; status: Status };
type Item = {
  id: string;
  category: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  imageUrls: string[];
  available: boolean;
  proposal: Proposal | null;
};
type Data = { operator: string; restaurant: { name: string; logoUrl: string | null }; items: Item[] };

const EXTRA_PHOTOS = 4;
const BADGES: Record<Status, [string, string]> = {
  DRAFT: ["Brouillon, pas encore envoyé", "bg-amber-100 text-amber-800"],
  SUBMITTED: ["Envoyé à l'équipe", "bg-sky-100 text-sky-800"],
  APPLIED: ["Appliqué, en ligne", "bg-emerald-100 text-emerald-800"],
  REJECTED: ["Refusé par l'équipe", "bg-red-100 text-red-800"],
};

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error ?? "Problème de connexion. Réessayez."), { status: res.status });
  return json as T;
}

export default function MenuEditApp({ token }: { token: string }) {
  const base = `/api/plats-edition/${encodeURIComponent(token)}`;
  const [data, setData] = useState<Data | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await call<Data>(base));
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 404 || err.status === 410) setGone(err.message);
      else setLoadError(err.message);
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const upload = useCallback(
    async (photo: Blob, query = "") => {
      const res = await fetch(`${base}/images${query}`, { method: "POST", headers: { "Content-Type": photo.type }, body: photo });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Envoi de la photo impossible");
      return json.url as string;
    },
    [base],
  );

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, Item[]>();
    for (const i of data?.items ?? []) {
      if (q && !`${i.name} ${i.category} ${i.description ?? ""}`.toLowerCase().includes(q)) continue;
      map.set(i.category, [...(map.get(i.category) ?? []), i]);
    }
    return [...map.entries()];
  }, [data, search]);

  if (gone)
    return (
      <Page>
        <div className={`${card} p-6 text-center`}>
          <p className="text-lg font-semibold">Lien fermé</p>
          <p className="mt-2 text-stone-600">{gone}</p>
        </div>
      </Page>
    );
  if (!data)
    return (
      <Page>
        {loadError ? (
          <div className="py-16 text-center">
            <p className="text-stone-600">{loadError}</p>
            <button className={`${secondary} mt-4`} onClick={() => void load()}>
              Réessayer
            </button>
          </div>
        ) : (
          <p className="py-16 text-center text-stone-500">Chargement…</p>
        )}
      </Page>
    );

  const drafts = data.items.filter((i) => i.proposal?.status === "DRAFT").length;
  const submitted = data.items.filter((i) => i.proposal?.status === "SUBMITTED").length;
  const setProposal = (id: string, proposal: Proposal | null) => setData((d) => d && { ...d, items: d.items.map((i) => (i.id === id ? { ...i, proposal } : i)) });

  const send = async () => {
    setSending(true);
    setNotice(null);
    try {
      const { sent } = await call<{ sent: number }>(`${base}/submit`, "POST");
      setNotice({ ok: true, text: `${sent} plat${sent > 1 ? "s" : ""} envoyé${sent > 1 ? "s" : ""} à l'équipe. Ils seront en ligne dès qu'elle les aura validés.` });
      await load();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
    } finally {
      setSending(false);
    }
  };

  return (
    <Page>
      <header className="mb-4 flex items-center gap-3">
        {data.restaurant.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- logo fourni par le restaurant
          <img src={data.restaurant.logoUrl} alt="" className="h-12 w-12 rounded-full object-cover" />
        )}
        <div>
          <h1 className="text-xl font-bold">{data.restaurant.name}</h1>
          <p className="text-sm text-stone-600">Édition des plats · {data.operator}</p>
        </div>
      </header>

      <div className={`${card} mb-4 space-y-1 p-4 text-sm text-stone-700`}>
        <p>Changez les photos, les noms et les descriptions des plats. Vos changements ne sont pas visibles des clients.</p>
        <p>Quand vous avez fini, appuyez sur « Envoyer à l&apos;équipe ». L&apos;équipe Zedeka vérifie et met en ligne.</p>
        {submitted > 0 && <p className="font-medium text-sky-800">{submitted} plat{submitted > 1 ? "s" : ""} en attente de validation par l&apos;équipe.</p>}
      </div>

      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Chercher un plat" aria-label="Chercher un plat" className={`${input} mb-4`} />

      <div className="space-y-6">
        {groups.map(([category, items]) => (
          <section key={category} className="space-y-2">
            <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-stone-500">{category}</h2>
            {items.map((item) =>
              open === item.id ? (
                <ItemForm
                  key={item.id}
                  item={item}
                  base={base}
                  upload={upload}
                  onClose={() => setOpen(null)}
                  onSave={async (body) => {
                    const { proposal } = await call<{ proposal: Proposal | null }>(`${base}/items/${item.id}`, "PUT", body);
                    setProposal(item.id, proposal);
                    setOpen(null);
                  }}
                  onCancel={async () => {
                    await call(`${base}/items/${item.id}`, "DELETE");
                    setProposal(item.id, null);
                    setOpen(null);
                  }}
                />
              ) : (
                <ItemRow key={item.id} item={item} onEdit={() => setOpen(item.id)} />
              ),
            )}
          </section>
        ))}
        {!groups.length && <p className="py-8 text-center text-stone-500">Aucun plat trouvé.</p>}
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-stone-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto max-w-lg space-y-2">
          {notice && <p className={`text-sm ${notice.ok ? "text-emerald-700" : "text-red-700"}`}>{notice.text}</p>}
          <button className={primary} disabled={!drafts || sending} onClick={() => void send()}>
            {sending ? "Envoi…" : drafts ? `Envoyer à l'équipe (${drafts} plat${drafts > 1 ? "s" : ""})` : "Aucun brouillon à envoyer"}
          </button>
        </div>
      </div>
    </Page>
  );
}

// Plat tel qu'il sera après la proposition (ou tel qu'il est en ligne, sans proposition en cours).
const shown = (item: Item) => (item.proposal && item.proposal.status !== "APPLIED" ? item.proposal : item);

function ItemRow({ item, onEdit }: { item: Item; onEdit: () => void }) {
  const view = shown(item);
  const badge = item.proposal ? BADGES[item.proposal.status] : null;
  return (
    <button type="button" onClick={onEdit} className={`${card} flex w-full items-start gap-3 p-3 text-left`}>
      {view.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- photo du plat
        <img src={thumbOf(view.imageUrl)} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
      ) : (
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-[11px] text-stone-400">Sans photo</div>
      )}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{view.name}</p>
        <p className={`line-clamp-2 text-sm ${view.description ? "text-stone-600" : "italic text-stone-400"}`}>{view.description || "Pas de description"}</p>
        <p className="mt-1 text-xs text-stone-500">
          {fcfa(item.price)}
          {!item.available && " · indisponible"}
          {view.imageUrls.length > 0 && ` · ${view.imageUrls.length} photo${view.imageUrls.length > 1 ? "s" : ""} en plus`}
        </p>
        {badge && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badge[1]}`}>{badge[0]}</span>}
      </div>
      <span className="shrink-0 text-sm font-medium text-emerald-700">Modifier</span>
    </button>
  );
}

type Body = { name: string; description: string | null; imageUrl: string | null; imageUrls: string[]; note: string | null };

function ItemForm({
  item,
  base,
  upload,
  onSave,
  onCancel,
  onClose,
}: {
  item: Item;
  base: string;
  upload: (photo: Blob, query?: string) => Promise<string>;
  onSave: (body: Body) => Promise<void>;
  onCancel: () => Promise<void>;
  onClose: () => void;
}) {
  const start = shown(item);
  const [description, setDescription] = useState(start.description ?? "");
  // Photo principale choisie dans la bibliothèque : le champ photo repart avec ce lien.
  const [mainPhoto, setMainPhoto] = useState<{ url: string | null; n: number }>({ url: start.imageUrl, n: 0 });
  const [libraryText, setLibraryText] = useState<string | null>(null);
  const [busy, setBusy] = useState(0); // photos en cours d'envoi
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onBusy = (b: boolean) => setBusy((n) => n + (b ? 1 : -1));
  const pending = item.proposal && item.proposal.status !== "APPLIED";

  const run = async (fn: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className={`${card} space-y-4 p-4`}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const text = (k: string) => String(f.get(k) ?? "").trim();
        const extra = Array.from({ length: EXTRA_PHOTOS }, (_, i) => text(`extra${i}`)).filter(Boolean);
        void run(() => onSave({ name: text("name"), description: text("description") || null, imageUrl: text("imageUrl") || null, imageUrls: extra, note: text("note") || null }));
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">Modifier « {item.name} »</p>
        <span className="text-sm text-stone-500">{fcfa(item.price)}</span>
      </div>
      {item.proposal?.status === "REJECTED" && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">L&apos;équipe a refusé ce changement. Corrigez-le puis renvoyez-le.</p>}

      <label className="block space-y-1 text-sm">
        <span className="font-medium">Nom du plat</span>
        <input name="name" defaultValue={start.name} required maxLength={120} className={input} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Description</span>
        <textarea name="description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} rows={4} placeholder="Ingrédients, accompagnement, portion…" className={input} />
        <span className="block text-right text-xs text-stone-500">{description.length}/300</span>
      </label>

      <div className="space-y-1 text-sm">
        <p className="font-medium">Photo principale</p>
        <PhotoField key={mainPhoto.n} initial={mainPhoto.url} upload={upload} onBusy={onBusy} className="" />
        <LibraryPicker
          base={base}
          initialQuery={start.name}
          onPick={(url, text) => {
            setMainPhoto((p) => ({ url, n: p.n + 1 }));
            if (!text) return;
            if (!description.trim()) setDescription(text.slice(0, 300));
            else if (text.trim() !== description.trim()) setLibraryText(text.slice(0, 300));
          }}
        />
        {libraryText && (
          <div className="rounded-lg bg-stone-100 p-2 text-xs text-stone-700">
            <p>Description de la bibliothèque : « {libraryText} »</p>
            <button
              type="button"
              className="mt-1 font-medium text-emerald-700"
              onClick={() => {
                setDescription(libraryText);
                setLibraryText(null);
              }}
            >
              Utiliser cette description
            </button>
          </div>
        )}
      </div>
      <div className="space-y-2 text-sm">
        <p className="font-medium">Photos en plus (fiche du plat, {EXTRA_PHOTOS} au plus)</p>
        {Array.from({ length: EXTRA_PHOTOS }, (_, i) => (
          <PhotoField key={i} name={`extra${i}`} initial={start.imageUrls[i] ?? null} upload={upload} onBusy={onBusy} className="" />
        ))}
      </div>

      <label className="block space-y-1 text-sm">
        <span className="font-medium">Mot pour l&apos;équipe (facultatif)</span>
        <input name="note" defaultValue={item.proposal?.status === "APPLIED" ? "" : (item.proposal?.note ?? "")} maxLength={300} placeholder="Ex. photo prise ce matin au restaurant" className={input} />
      </label>

      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="space-y-2">
        <button className={primary} disabled={saving || busy > 0}>
          {busy > 0 ? "Envoi de la photo…" : saving ? "Enregistrement…" : "Enregistrer le brouillon"}
        </button>
        <button type="button" className={secondary} onClick={onClose} disabled={saving}>
          Fermer sans enregistrer
        </button>
        {pending && (
          <button type="button" className="w-full py-2 text-sm text-red-700" disabled={saving} onClick={() => void run(onCancel)}>
            Annuler mes changements sur ce plat
          </button>
        )}
      </div>
    </form>
  );
}

type LibraryItem = { id: string; name: string; description: string | null; category: string | null; restaurant: string | null; origin: string; licence: string | null; credit: string | null; thumbUrl: string | null; usable: boolean };

// Bibliothèque photos de Zedeka : l'opérateur cherche un modèle. Une photo autorisée sur la carte peut être choisie
// (copiée dans les photos du restaurant) ; les autres (TikTok, autres restaurants, licences à crédit) servent de modèle.
function LibraryPicker({ base, initialQuery, onPick }: { base: string; initialQuery: string; onPick: (url: string, description: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(initialQuery);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const find = async (text: string) => {
    setError(null);
    setItems(null);
    try {
      setItems((await call<{ items: LibraryItem[] }>(`${base}/bibliotheque?q=${encodeURIComponent(text)}`)).items);
    } catch (e) {
      setError((e as Error).message);
      setItems([]);
    }
  };
  const choose = async (item: LibraryItem) => {
    setBusy(item.id);
    setError(null);
    try {
      const { url, description } = await call<{ url: string; description: string | null }>(`${base}/bibliotheque/${item.id}`, "POST");
      onPick(url, description);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!open)
    return (
      <button
        type="button"
        className="text-sm font-medium text-emerald-700"
        onClick={() => {
          setOpen(true);
          void find(q);
        }}
      >
        Choisir dans la bibliothèque Zedeka
      </button>
    );
  return (
    <div className="space-y-2 rounded-lg border border-stone-200 p-2">
      <div className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void find(q);
            }
          }}
          placeholder="Ex. poulet braisé, attiéké"
          aria-label="Chercher dans la bibliothèque"
          className={`${input} min-w-0 flex-1`}
        />
        <button type="button" className="shrink-0 rounded-lg bg-stone-100 px-3 text-sm" onClick={() => void find(q)}>
          Chercher
        </button>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {items === null ? (
        <p className="py-2 text-center text-sm text-stone-500">Recherche…</p>
      ) : !items.length ? (
        <p className="py-2 text-center text-sm text-stone-500">Aucune photo trouvée. Essayez un autre mot.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {items.map((i) => (
            <div key={i.id} className="overflow-hidden rounded-lg border border-stone-200 bg-white text-xs">
              {i.thumbUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- photo de la bibliothèque
                <img src={i.thumbUrl} alt={i.name} loading="lazy" className="aspect-[4/3] w-full object-cover" />
              )}
              <div className="space-y-1 p-2">
                <p className="font-medium">{i.name}</p>
                {i.usable ? (
                  <button type="button" disabled={!!busy} className="w-full rounded-md bg-emerald-600 py-1 font-medium text-white disabled:opacity-50" onClick={() => void choose(i)}>
                    {busy === i.id ? "Copie…" : "Utiliser cette photo"}
                  </button>
                ) : (
                  <p className="text-stone-500">Modèle seulement : prenez une photo dans le même style.</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="w-full py-1 text-sm text-stone-600" onClick={() => setOpen(false)}>
        Fermer la bibliothèque
      </button>
    </div>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto min-h-dvh max-w-lg bg-stone-50 px-4 pt-6 pb-40">{children}</main>;
}
