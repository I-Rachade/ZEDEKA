"use client";

import { useState } from "react";
import type { AdminMenuItem } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost } from "./ui";

// Ordre de la carte : remonter les rubriques et les plats qui se commandent le plus (burger, shawarma…) et descendre
// ce qui n'est pas le fort de la maison. La page client montre les rubriques dans cet ordre, puis les plats.

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;
type Fetcher = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;
type Group = { name: string; items: AdminMenuItem[] };

// Rubriques dans l'ordre de leur premier plat, comme sur la page client.
export function groupsOf(items: AdminMenuItem[]): Group[] {
  const map = new Map<string, AdminMenuItem[]>();
  for (const item of items) map.set(item.category, [...(map.get(item.category) ?? []), item]);
  return [...map].map(([name, list]) => ({ name, items: list }));
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [picked] = next.splice(from, 1);
  next.splice(to, 0, picked);
  return next;
}

const arrow = "grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-stone-300 bg-surface text-sm hover:bg-stone-50 disabled:opacity-30 pointer-coarse:h-10 pointer-coarse:w-10";

function Arrows({ index, count, onMove, label }: { index: number; count: number; onMove: (to: number) => void; label: string }) {
  const t = useT();
  return (
    <div className="flex shrink-0 gap-1">
      <button type="button" disabled={index === 0} onClick={() => onMove(0)} className={arrow} aria-label={t("Tout en haut : {name}", { name: label })} title={t("Tout en haut")}>
        ⤒
      </button>
      <button type="button" disabled={index === 0} onClick={() => onMove(index - 1)} className={arrow} aria-label={t("Monter : {name}", { name: label })} title={t("Monter")}>
        ↑
      </button>
      <button type="button" disabled={index === count - 1} onClick={() => onMove(index + 1)} className={arrow} aria-label={t("Descendre : {name}", { name: label })} title={t("Descendre")}>
        ↓
      </button>
      <button type="button" disabled={index === count - 1} onClick={() => onMove(count - 1)} className={arrow} aria-label={t("Tout en bas : {name}", { name: label })} title={t("Tout en bas")}>
        ⤓
      </button>
    </div>
  );
}

export default function MenuOrder({ items, fetcher, base, run, reload }: { items: AdminMenuItem[]; fetcher: Fetcher; base: string; run: Run; reload: () => Promise<void> }) {
  const t = useT();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [saved, setSaved] = useState(false);
  if (items.length < 2) return null;

  if (!groups)
    return (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-stone-50 p-3 text-sm">
        <span className="text-stone-700">
          {saved ? t("Ordre enregistré. Les clients voient la carte dans ce nouvel ordre.") : t("Mettez en haut les rubriques et les plats les plus commandés.")}
        </span>
        <button
          type="button"
          onClick={() => {
            setSaved(false);
            setGroups(groupsOf(items));
          }}
          className={buttonGhost}
        >
          {t("Changer l'ordre")}
        </button>
      </div>
    );

  const moveItem = (g: number, from: number, to: number) => setGroups(groups.map((group, i) => (i === g ? { ...group, items: move(group.items, from, to) } : group)));

  return (
    <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
      <p className="mb-3 text-sm text-stone-700">{t("Les flèches à côté d'une rubrique la déplacent avec tous ses plats. Celles d'un plat le déplacent dans sa rubrique.")}</p>
      <ol className="space-y-3">
        {groups.map((group, g) => (
          <li key={group.name} className="rounded-lg border border-stone-200 bg-surface">
            <div className="flex items-center justify-between gap-2 border-b border-stone-100 p-2">
              <p className="min-w-0 truncate font-semibold">
                {g + 1}. {group.name} <span className="text-sm font-normal text-stone-500">· {t("{n} plat(s)", { n: group.items.length })}</span>
              </p>
              <Arrows index={g} count={groups.length} label={group.name} onMove={(to) => setGroups(move(groups, g, to))} />
            </div>
            <ol className="divide-y divide-stone-100">
              {group.items.map((item, i) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-1.5 pl-4 pr-2 text-sm">
                  <span className={`min-w-0 truncate ${item.available ? "" : "opacity-50"}`}>
                    {i + 1}. {item.name}
                  </span>
                  <Arrows index={i} count={group.items.length} label={item.name} onMove={(to) => moveItem(g, i, to)} />
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className={button}
          onClick={async () => {
            const ids = groups.flatMap((group) => group.items.map((item) => item.id));
            const ok = await run(async () => {
              await fetcher(`${base}/menu-order`, { method: "PUT", body: { ids } });
              await reload();
            });
            if (ok) {
              setGroups(null);
              setSaved(true);
            }
          }}
        >
          {t("Enregistrer l'ordre")}
        </button>
        <button type="button" onClick={() => setGroups(null)} className={buttonGhost}>
          {t("Annuler")}
        </button>
      </div>
    </div>
  );
}
