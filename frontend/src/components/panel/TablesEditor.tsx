"use client";

import { askConfirm } from "@/components/AlertDialog";
import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { button, buttonGhost, Card, Empty, input } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { useT } from "@/lib/i18n/client";
import { fcfa } from "@/lib/api";

export type Table = { id: string; number: number; token: string; zoneId?: string | null };
// Zone de tables (ex. tables 1 à 5 « Entrée », 6 à 10 « Rooftop ») et règles de ses plats : retiré de la carte
// (hidden) ou écart de prix en FCFA (extra, sur le plat et ses variantes).
type ZoneRule = { menuItemId: string; hidden: boolean; extra: number };
type Zone = { id: string; name: string; items: ZoneRule[] };
type ZoneMenuItem = { id: string; name: string; category: string; price: number; available: boolean; onSiteOnly: boolean; variants: { name: string; price: number }[] };
type Zones = { zones: Zone[]; menu: ZoneMenuItem[] };
type Run = (fn: () => Promise<unknown>) => Promise<boolean>;
type Fetcher = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;

// Ajout des tables et leurs QR codes, partagé par l'espace restaurant (base "") et l'admin
// (base "/restaurants/<id>") : les routes /tables sont les mêmes des deux côtés.
export default function TablesEditor({
  tables,
  fetcher,
  base = "",
  run,
  reload,
  restaurant,
}: {
  tables: Table[];
  fetcher: Fetcher;
  base?: string;
  run: Run;
  reload: () => Promise<unknown> | void;
  restaurant: string;
}) {
  const [count, setCount] = useState("");
  const [origin, setOrigin] = useState("");
  const [zones, setZones] = useState<Zones | null>(null);
  const t = useT();
  useEffect(() => setOrigin(window.location.origin), []);
  const loadZones = useCallback(async () => setZones((await fetcher(`${base}/tables/zones`)) as Zones), [fetcher, base]);
  useEffect(() => {
    loadZones().catch(() => setZones({ zones: [], menu: [] }));
  }, [loadZones]);
  const zoneName = (id?: string | null) => zones?.zones.find((z) => z.id === id)?.name ?? "";

  const add = (n: number) =>
    run(async () => {
      await fetcher(`${base}/tables`, { method: "POST", body: { count: n } });
      setCount("");
      await reload();
    });

  return (
    <>
      <Card title="Ajouter des tables" icon="plus" className="print:hidden">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add(Number(count) || 1);
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="text-sm">
            {t("Nombre de tables")}
            <input type="number" min={1} max={50} required value={count} onChange={(e) => setCount(e.target.value)} placeholder="10" className={`${input} mt-1 w-28`} />
          </label>
          <button className={button}>{t("Ajouter")}</button>
          <p className="w-full text-xs text-stone-500">
            {tables.length
              ? t("Les nouvelles tables sont numérotées à la suite (à partir de la table {n}).", { n: Math.max(...tables.map((x) => x.number)) + 1 })
              : t("Les tables sont numérotées 1, 2, 3…")}
          </p>
        </form>
      </Card>

      {tables.length > 0 && zones && (
        <ZonesCard
          zones={zones}
          tables={tables}
          fetcher={fetcher}
          base={base}
          run={run}
          onChange={async (next) => {
            setZones(next);
            await reload();
          }}
        />
      )}

      {tables.length === 0 ? (
        <Empty>{t("Aucune table pour le moment.")}</Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2 print:gap-6">
          {tables.map((table) => (
            <TableCard
              key={table.id}
              table={table}
              url={origin ? `${origin}/t/${table.token}` : ""}
              restaurant={restaurant}
              zone={zoneName(table.zoneId)}
              zones={zones?.zones ?? []}
              onZone={(zoneId) =>
                run(async () => {
                  await fetcher(`${base}/tables/${table.id}`, { method: "PATCH", body: { zoneId } });
                  await reload();
                })
              }
              onRenew={async () =>
                (await askConfirm(t("Créer un nouveau QR code pour la table {number} ? L'ancien ne marchera plus.", { number: table.number }), t("Nouveau QR code"))) &&
                run(async () => {
                  await fetcher(`${base}/tables/${table.id}/renew`, { method: "POST" });
                  await reload();
                })
              }
              onDelete={async () =>
                (await askConfirm(t("Supprimer la table {number} ? Son QR code ne marchera plus.", { number: table.number }), t("Supprimer"), { destructive: true })) &&
                run(async () => {
                  await fetcher(`${base}/tables/${table.id}`, { method: "DELETE" });
                  await reload();
                })
              }
            />
          ))}
        </ul>
      )}
    </>
  );
}

function TableCard({
  table,
  url,
  restaurant,
  zone,
  zones,
  onZone,
  onRenew,
  onDelete,
}: {
  table: Table;
  url: string;
  restaurant: string;
  zone: string;
  zones: Zone[];
  onZone: (zoneId: string | null) => void;
  onRenew: () => void;
  onDelete: () => void;
}) {
  const [png, setPng] = useState("");
  const t = useT();
  useEffect(() => {
    if (url) QRCode.toDataURL(url, { width: 600, margin: 2 }).then(setPng);
  }, [url]);

  return (
    // Une carte par table, prête à imprimer et à poser sur la table.
    <li className="flex break-inside-avoid flex-col items-center rounded-xl border border-stone-200 bg-surface p-4 text-center print:border-2 print:border-stone-800">
      {restaurant && <p className="text-sm font-medium text-stone-600">{restaurant}</p>}
      <p className="text-3xl font-extrabold">{t("Table {number}", { number: table.number })}</p>
      {zone && <p className="text-sm font-semibold text-emerald-800">{zone}</p>}
      {/* eslint-disable-next-line @next/next/no-img-element -- image générée localement (data URL) */}
      {png ? <img src={png} alt={t("QR code de la table {number}", { number: table.number })} className="my-2 h-48 w-48" /> : <div className="my-2 h-48 w-48 animate-pulse rounded bg-stone-100" />}
      <p className="text-sm font-semibold">{t("Scannez pour commander")}</p>
      <p className="text-xs text-stone-500">{t("Nous vous servons à table.")}</p>
      {zones.length > 0 && (
        <label className="mt-2 flex items-center gap-2 text-xs text-stone-600 print:hidden">
          {t("Zone")}
          <select value={table.zoneId ?? ""} onChange={(e) => onZone(e.target.value || null)} className={`${input} w-auto py-1`}>
            <option value="">{t("Sans zone")}</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="mt-3 flex flex-wrap justify-center gap-2 print:hidden">
        {png && (
          <a href={png} download={`qr-table-${table.number}.png`} className={buttonGhost}>
            <Icon name="download" className="h-4 w-4" /> {t("Télécharger")}
          </a>
        )}
        <button onClick={onRenew} className={buttonGhost} title={t("Nouveau QR code")}>
          <Icon name="refresh" className="h-4 w-4" />
          <span className="sr-only">{t("Nouveau QR code")}</span>
        </button>
        <button onClick={onDelete} className={`${buttonGhost} text-red-700`} title={t("Supprimer la table")}>
          <Icon name="trash" className="h-4 w-4" />
          <span className="sr-only">{t("Supprimer la table")}</span>
        </button>
      </div>
      <p className="mt-2 break-all text-[11px] text-stone-400 print:hidden">{url}</p>
    </li>
  );
}

// Zones de tables : regrouper les tables (ex. 1 à 5 « Entrée », 6 à 10 « Rooftop »), puis, par zone, retirer des plats
// de la carte ou changer leur prix. Une table sans zone garde la carte et les prix normaux.
function ZonesCard({
  zones,
  tables,
  fetcher,
  base,
  run,
  onChange,
}: {
  zones: Zones;
  tables: Table[];
  fetcher: Fetcher;
  base: string;
  run: Run;
  onChange: (z: Zones) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const call = (path: string, method: string, body?: unknown) =>
    run(async () => {
      await onChange((await fetcher(`${base}/tables/zones${path}`, { method, body })) as Zones);
    });
  const range = (f: string, x: string) => (f ? { from: Number(f), to: Number(x || f) } : {});

  return (
    <Card title="Zones de tables" icon="grid" className="print:hidden">
      <p className="text-sm text-stone-600">
        {t("Regroupez vos tables (ex. tables 1 à 5 : Entrée, 6 à 10 : Rooftop). Dans chaque zone, vous pouvez retirer des plats ou changer leur prix. Une table sans zone garde la carte et les prix normaux.")}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          call("", "POST", { name, ...range(from, to) }).then((ok) => {
            if (!ok) return;
            setName("");
            setFrom("");
            setTo("");
          });
        }}
        className="mt-3 flex flex-wrap items-end gap-2"
      >
        <label className="text-sm">
          {t("Nom de la zone")}
          <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Rooftop")} className={`${input} mt-1 w-44`} />
        </label>
        <label className="text-sm">
          {t("Tables de")}
          <input type="number" min={1} value={from} onChange={(e) => setFrom(e.target.value)} placeholder="6" className={`${input} mt-1 w-20`} />
        </label>
        <label className="text-sm">
          {t("à")}
          <input type="number" min={1} value={to} onChange={(e) => setTo(e.target.value)} placeholder="10" className={`${input} mt-1 w-20`} />
        </label>
        <button className={button}>{t("Créer la zone")}</button>
      </form>

      {zones.zones.length > 0 && (
        <ul className="mt-4 divide-y divide-stone-200">
          {zones.zones.map((zone) => {
            const numbers = tables.filter((x) => x.zoneId === zone.id).map((x) => x.number);
            const hidden = zone.items.filter((r) => r.hidden).length;
            const priced = zone.items.filter((r) => !r.hidden && r.extra !== 0).length;
            return (
              <li key={zone.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{zone.name}</p>
                    <p className="text-xs text-stone-500">
                      {numbers.length ? t("Tables {list}", { list: numbers.join(", ") }) : t("Aucune table dans cette zone")}
                      {" · "}
                      {hidden || priced ? t("{hidden} plat(s) retiré(s), {priced} prix changé(s)", { hidden, priced }) : t("Carte et prix normaux")}
                    </p>
                  </div>
                  <button type="button" onClick={() => setEditing(editing === zone.id ? null : zone.id)} className={buttonGhost}>
                    <Icon name="menu" className="h-4 w-4" /> {t("Plats et prix")}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = window.prompt(t("Nouveau nom de la zone"), zone.name)?.trim();
                      if (next && next !== zone.name) await call(`/${zone.id}`, "PATCH", { name: next });
                    }}
                    className={buttonGhost}
                    title={t("Renommer")}
                  >
                    <Icon name="edit" className="h-4 w-4" />
                    <span className="sr-only">{t("Renommer")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () =>
                      (await askConfirm(t("Supprimer la zone {name} ? Ses tables restent, avec la carte et les prix normaux.", { name: zone.name }), t("Supprimer"), { destructive: true })) &&
                      call(`/${zone.id}`, "DELETE")
                    }
                    className={`${buttonGhost} text-red-700`}
                    title={t("Supprimer la zone")}
                  >
                    <Icon name="trash" className="h-4 w-4" />
                    <span className="sr-only">{t("Supprimer la zone")}</span>
                  </button>
                </div>
                <AddRange onAdd={(f, x) => call(`/${zone.id}`, "PATCH", range(f, x))} />
                {editing === zone.id && <ZoneMenu zone={zone} menu={zones.menu} onSave={(items) => call(`/${zone.id}/items`, "PUT", { items }).then((ok) => ok && setEditing(null))} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// Ranger d'un coup des tables dans la zone, par numéros (ex. 6 à 10).
function AddRange({ onAdd }: { onAdd: (from: string, to: string) => Promise<boolean> }) {
  const t = useT();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onAdd(from, to).then((ok) => {
          if (!ok) return;
          setFrom("");
          setTo("");
        });
      }}
      className="mt-2 flex flex-wrap items-center gap-2 text-xs text-stone-600"
    >
      {t("Ajouter les tables de")}
      <input type="number" min={1} required value={from} onChange={(e) => setFrom(e.target.value)} className={`${input} w-16 py-1`} aria-label={t("Première table")} />
      {t("à")}
      <input type="number" min={1} value={to} onChange={(e) => setTo(e.target.value)} className={`${input} w-16 py-1`} aria-label={t("Dernière table")} />
      <button className={`${buttonGhost} py-1`}>{t("Ajouter")}</button>
    </form>
  );
}

// Carte de la zone : chaque plat proposé ou non, et son écart de prix (+500 : 500 F de plus ; -200 : 200 F de moins).
function ZoneMenu({ zone, menu, onSave }: { zone: Zone; menu: ZoneMenuItem[]; onSave: (items: ZoneRule[]) => void }) {
  const t = useT();
  const [rules, setRules] = useState<Record<string, { hidden: boolean; extra: string }>>(() =>
    Object.fromEntries(zone.items.map((r) => [r.menuItemId, { hidden: r.hidden, extra: r.extra ? String(r.extra) : "" }])),
  );
  const byCategory = useMemo(() => {
    const groups = new Map<string, ZoneMenuItem[]>();
    for (const m of menu) groups.set(m.category, [...(groups.get(m.category) ?? []), m]);
    return [...groups];
  }, [menu]);
  const set = (id: string, patch: Partial<{ hidden: boolean; extra: string }>) => setRules((r) => ({ ...r, [id]: { ...(r[id] ?? { hidden: false, extra: "" }), ...patch } }));

  if (!menu.length) return <Empty>{t("La carte est vide : ajoutez d'abord des plats.")}</Empty>;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(Object.entries(rules).map(([menuItemId, r]) => ({ menuItemId, hidden: r.hidden, extra: Math.round(Number(r.extra) || 0) })));
      }}
      className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3"
    >
      <p className="text-xs text-stone-600">
        {t("Décochez un plat pour le retirer de cette zone. Écart de prix : +500 pour 500 F de plus, -200 pour 200 F de moins (aussi sur ses variantes).")}
      </p>
      {byCategory.map(([category, items]) => (
        <fieldset key={category} className="mt-3">
          <legend className="text-xs font-semibold uppercase text-stone-500">{category}</legend>
          <ul className="mt-1 space-y-1">
            {items.map((m) => {
              const r = rules[m.id] ?? { hidden: false, extra: "" };
              const extra = Math.round(Number(r.extra) || 0);
              const base = m.variants.length ? Math.min(...m.variants.map((v) => v.price)) : m.price;
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input type="checkbox" checked={!r.hidden} onChange={(e) => set(m.id, { hidden: !e.target.checked })} className="h-4 w-4" />
                    <span className={r.hidden ? "text-stone-400 line-through" : ""}>{m.name}</span>
                    {!m.available && <span className="text-xs text-stone-400">({t("indisponible")})</span>}
                  </label>
                  <input
                    type="number"
                    step={50}
                    value={r.extra}
                    disabled={r.hidden}
                    onChange={(e) => set(m.id, { extra: e.target.value })}
                    placeholder="+0"
                    aria-label={t("Écart de prix pour {name}", { name: m.name })}
                    className={`${input} w-24 py-1`}
                  />
                  <span className="w-28 text-right text-xs tabular-nums text-stone-600">
                    {r.hidden ? "—" : m.variants.length ? t("dès {price}", { price: fcfa(Math.max(0, base + extra)) }) : fcfa(Math.max(0, base + extra))}
                  </span>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
      <button className={`${button} mt-3`}>{t("Enregistrer la zone")}</button>
    </form>
  );
}
