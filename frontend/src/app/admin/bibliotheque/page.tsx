"use client";

// i18n-ignore-file : outil interne de l'équipe (bibliothèque photos des plats), en français seulement.

import { useState } from "react";
import { askConfirm } from "@/components/AlertDialog";
import { adminFetch, roleOf, useStaff } from "@/lib/admin";
import { button, buttonGhost, Card, Empty, ErrorNote, input, Loading } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Bibliothèque photos des plats (backend/src/photoLibrary.ts) : les photos de référence synchronisées depuis le dossier
// base-photos-plats du PC, avec leur description. L'équipe cherche, corrige une description et choisit quelles photos
// peuvent aller sur la carte des clients. Les opérateurs des liens d'édition y cherchent leurs modèles.

type Item = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string | null;
  restaurant: string | null;
  origin: string;
  licence: string | null;
  credit: string | null;
  sourceUrl: string | null;
  onMenu: boolean;
  editedAt: string | null;
  editedBy: string | null;
  imageUrl: string | null;
  thumbUrl: string | null;
};
type Data = { total: number; page: number; pageSize: number; origins: Record<string, number>; items: Item[] };

const ORIGINS: [string, string][] = [
  ["", "Toutes"],
  ["commons", "Commons"],
  ["wikidata", "Wikidata"],
  ["zedeka", "Cartes Zedeka"],
  ["tiktok", "TikTok"],
  ["import", "Imports"],
];

// Clé de synchronisation (audit du 15 décembre 2026) : directeur seul. L'ancienne clé, tirée du secret de l'admin,
// marche jusqu'à ce qu'une nouvelle soit tirée ; la nouvelle n'est montrée qu'une fois.
function SyncKey() {
  const [key, setKey] = useState<{ key: string | null; rotated: boolean; endpoint: string } | null>(null);
  const action = useAction();
  const director = roleOf(useStaff()) === "DIRECTOR";
  if (!director) return <p className="text-sm text-stone-600">La clé de synchronisation est gérée par le directeur.</p>;
  const regenerate = () =>
    void action.run(async () => {
      if (!(await askConfirm("Tirer une nouvelle clé ? L'ancienne cesse de marcher : collez la nouvelle dans l'outil du PC.", "Nouvelle clé"))) return;
      setKey(await adminFetch("/photo-library/sync-key", { method: "POST", body: {} }));
    });
  return (
    <div className="space-y-2 text-sm">
      <p className="text-stone-600">L&apos;outil du dossier base-photos-plats (PC de la direction) envoie les photos ici et récupère les descriptions corrigées. Il a besoin de cette clé.</p>
      {key ? (
        <div className="space-y-1 rounded-lg bg-stone-50 p-3 font-mono text-xs break-all">
          <p>Adresse : {key.endpoint}</p>
          <p>
            Clé :{" "}
            {key.key ?? "déjà tirée, plus jamais affichée : tirez-en une nouvelle si elle est perdue"}
          </p>
          {key.key && key.rotated && <p className="font-sans text-amber-800">Copiez-la maintenant : elle ne sera plus affichée.</p>}
        </div>
      ) : (
        <button className={buttonGhost} onClick={() => void action.run(async () => setKey(await adminFetch("/photo-library/sync-key")))}>
          Afficher la clé de synchronisation
        </button>
      )}
      <button className={buttonGhost} onClick={regenerate}>
        Tirer une nouvelle clé
      </button>
      <ErrorNote message={action.error} />
    </div>
  );
}

function Edit({ item, onSaved }: { item: Item; onSaved: (i: Item) => void }) {
  const action = useAction();
  const [description, setDescription] = useState(item.description ?? "");
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        await action.run(async () => {
          onSaved(
            await adminFetch<Item>(`/photo-library/${item.id}`, {
              method: "PATCH",
              body: { name: String(f.get("name") ?? ""), description: description.trim() || null, category: String(f.get("category") ?? "").trim() || null },
            }),
          );
        });
      }}
    >
      <input name="name" defaultValue={item.name} required maxLength={160} className={input} aria-label="Nom du plat" />
      <input name="category" defaultValue={item.category ?? ""} maxLength={120} placeholder="Catégorie" className={input} aria-label="Catégorie" />
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} rows={4} placeholder="Description du plat" className={input} aria-label="Description" />
      <button className={button}>Enregistrer</button>
      <ErrorNote message={action.error} />
    </form>
  );
}

function Tile({ item, onSaved }: { item: Item; onSaved: (i: Item) => void }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-surface">
      {item.thumbUrl ? (
        <a href={item.imageUrl ?? undefined} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- photo de la bibliothèque */}
          <img src={item.thumbUrl} alt={item.name} loading="lazy" className="aspect-[4/3] w-full object-cover" />
        </a>
      ) : (
        <div className="grid aspect-[4/3] place-items-center bg-stone-100 text-xs text-stone-400">Photo pas encore envoyée</div>
      )}
      <div className="flex flex-1 flex-col gap-1 p-3 text-sm">
        <p className="font-semibold">{item.name}</p>
        {item.category && <p className="text-xs text-stone-500">{item.category}</p>}
        <p className={`line-clamp-3 ${item.description ? "text-stone-700" : "italic text-stone-400"}`}>{item.description || "Pas de description"}</p>
        <p className="mt-auto pt-1 text-xs text-stone-500">
          {item.restaurant ? `${item.restaurant} · ` : ""}
          {item.licence ?? item.origin}
          {item.credit ? ` · ${item.credit}` : ""}
        </p>
        {item.editedAt && <p className="text-xs text-sky-700">Corrigée par {item.editedBy ?? "l'équipe"}</p>}
        <span className={`w-fit rounded-full px-2 py-0.5 text-xs font-medium ${item.onMenu ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-700"}`}>
          {item.onMenu ? "Peut aller sur la carte" : item.origin === "zedeka" ? "Carte de son restaurant seulement" : "Modèle seulement"}
        </span>
        <div className="flex flex-wrap gap-2 pt-1">
          <button className="text-xs font-medium text-emerald-700" onClick={() => setOpen((o) => !o)}>
            {open ? "Fermer" : "Modifier"}
          </button>
          <button
            className="text-xs font-medium text-stone-600"
            onClick={() => void action.run(async () => onSaved(await adminFetch<Item>(`/photo-library/${item.id}`, { method: "PATCH", body: { onMenu: !item.onMenu } })))}
          >
            {item.onMenu ? "Retirer de la carte" : "Autoriser sur la carte"}
          </button>
          {item.sourceUrl && (
            <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-xs text-stone-500 underline">
              Source
            </a>
          )}
        </div>
        <ErrorNote message={action.error} />
        {open && (
          <Edit
            item={item}
            onSaved={(i) => {
              onSaved(i);
              setOpen(false);
            }}
          />
        )}
      </div>
    </div>
  );
}

export default function PhotoLibraryPage() {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [origin, setOrigin] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page) });
  if (search) params.set("q", search);
  if (origin) params.set("origin", origin);
  const { data, error, reload } = useAdmin<Data>(`/photo-library?${params}`);
  const [local, setLocal] = useState<Record<string, Item>>({});
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const all = data ? Object.values(data.origins).reduce((s, n) => s + n, 0) : 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Bibliothèque photos</h1>
        <p className="text-sm text-stone-600">
          {all} photos de plats avec leur description. Les opérateurs des liens d&apos;édition y choisissent leurs photos. Rien ne va sur la carte sans « Appliquer ».
        </p>
      </div>

      <Card title="Synchronisation avec le PC">
        <SyncKey />
      </Card>

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(q.trim());
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un plat, un restaurant…" aria-label="Chercher" className={`${input} min-w-0 flex-1`} />
        <select
          value={origin}
          onChange={(e) => {
            setOrigin(e.target.value);
            setPage(1);
          }}
          aria-label="Source"
          className={`${input} w-auto`}
        >
          {ORIGINS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
              {v && data?.origins[v] !== undefined ? ` (${data.origins[v]})` : ""}
            </option>
          ))}
        </select>
        <button className={button}>Chercher</button>
      </form>

      <ErrorNote message={error} />
      {!data ? (
        <Loading />
      ) : !data.items.length ? (
        <Empty>{all ? "Aucune photo ne correspond." : "La bibliothèque est vide : lancez la synchronisation depuis le PC."}</Empty>
      ) : (
        <>
          <p className="text-sm text-stone-600">{data.total} résultat{data.total > 1 ? "s" : ""}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.items.map((i) => (
              <Tile key={i.id} item={local[i.id] ?? i} onSaved={(n) => setLocal((m) => ({ ...m, [n.id]: n }))} />
            ))}
          </div>
          <div className="flex items-center justify-center gap-3 text-sm">
            <button className={buttonGhost} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Précédent
            </button>
            <span>
              Page {page} / {pages}
            </span>
            <button className={buttonGhost} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              Suivant
            </button>
            <button className={buttonGhost} onClick={() => void reload()}>
              Actualiser
            </button>
          </div>
        </>
      )}
    </div>
  );
}
