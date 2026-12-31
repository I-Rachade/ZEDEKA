"use client";

import { askConfirm } from "@/components/AlertDialog";
import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { button, buttonGhost, Card, Empty, input } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { ServiceIcon } from "@/components/ServiceIcon";
import type { Upload } from "@/components/panel/MenuEditor";
import { ServiceIconPicker } from "@/components/panel/ServiceIconPicker";
import { useT } from "@/lib/i18n/client";
import { fcfa } from "@/lib/api";
import OpeningHoursEditor from "@/components/panel/OpeningHoursEditor";
import type { OpeningSlot } from "@/lib/restaurant";

// waiterId : serveur attribué à la table (vide : celui de sa zone).
export type Table = { id: string; number: number; token: string; zoneId?: string | null; waiterId?: string | null };
// Zone de tables (ex. tables 1 à 5 « Entrée », 6 à 10 « Rooftop ») et règles de ses plats : retiré de la carte
// (hidden) ou écart de prix en FCFA (extra, sur le plat et ses variantes).
type ZoneRule = { menuItemId: string; hidden: boolean; extra: number };
// Réglages de la zone (28 décembre 2026) : serveur, mise en avant (la carte ou le service), taille du bouton
// « Appeler », ouverture (suit le restaurant, hors service, ouverte restaurant fermé ; pour une durée) et horaires
// propres, services proposés aux clients de ses tables.
type ZoneService = { id: string; name: string; hint: string | null; icon: string | null };
type OpenMode = "FOLLOW" | "CLOSED" | "OPEN";
type Zone = {
  id: string;
  name: string;
  items: ZoneRule[];
  waiterId?: string | null;
  focus?: "MENU" | "SERVICE";
  bellSize?: "SMALL" | "MEDIUM" | "LARGE";
  openMode?: OpenMode;
  openUntil?: string | null;
  openingHours?: OpeningSlot[];
  services?: ZoneService[];
  availability?: { open: boolean; reason: string | null };
};
type StaffMember = { id: string; name: string; role: string };
type ZoneMenuItem = { id: string; name: string; category: string; price: number; available: boolean; onSiteOnly: boolean; variants: { name: string; price: number }[] };
type Zones = { zones: Zone[]; menu: ZoneMenuItem[]; staff?: StaffMember[] };
type Run = (fn: () => Promise<unknown>) => Promise<boolean>;
type Fetcher = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;

// Ajout des tables et leurs QR codes, partagé par l'espace restaurant (base "") et l'admin
// (base "/restaurants/<id>") : les routes /tables sont les mêmes des deux côtés.
export default function TablesEditor({
  tables,
  fetcher,
  upload,
  base = "",
  run,
  reload,
  restaurant,
}: {
  tables: Table[];
  fetcher: Fetcher;
  upload: (path: string, photo: Blob) => Promise<string>; // icône d'un service (adminUploadImage, restaurantUploadImage)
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
          upload={(photo) => upload(`${base}/images`, photo)}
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
              staff={zones?.staff ?? []}
              onZone={(zoneId) =>
                run(async () => {
                  await fetcher(`${base}/tables/${table.id}`, { method: "PATCH", body: { zoneId } });
                  await reload();
                })
              }
              onWaiter={(waiterId) =>
                run(async () => {
                  await fetcher(`${base}/tables/${table.id}`, { method: "PATCH", body: { waiterId } });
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
  staff,
  onZone,
  onWaiter,
  onRenew,
  onDelete,
}: {
  table: Table;
  url: string;
  restaurant: string;
  zone: string;
  zones: Zone[];
  staff: StaffMember[];
  onZone: (zoneId: string | null) => void;
  onWaiter: (waiterId: string | null) => void;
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
      {staff.length > 0 && (
        <label className="mt-2 flex items-center gap-2 text-xs text-stone-600 print:hidden">
          {t("Serveur")}
          <select value={table.waiterId ?? ""} onChange={(e) => onWaiter(e.target.value || null)} className={`${input} w-auto py-1`}>
            <option value="">{zoneWaiter(zones, staff, table.zoneId) ? t("Celui de la zone ({name})", { name: zoneWaiter(zones, staff, table.zoneId)! }) : t("Toute l'équipe")}</option>
            {staff.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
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

// Prénom et nom du serveur de la zone d'une table (pour « Celui de la zone »).
const zoneWaiter = (zones: Zone[], staff: StaffMember[], zoneId?: string | null) => {
  const id = zones.find((z) => z.id === zoneId)?.waiterId;
  return id ? (staff.find((m) => m.id === id)?.name ?? null) : null;
};

// Zones de tables : regrouper les tables (ex. 1 à 5 « Entrée », 6 à 10 « Rooftop »), puis, par zone, retirer des plats
// de la carte ou changer leur prix. Une table sans zone garde la carte et les prix normaux.
// Mise en page (29 décembre 2026) : une carte par zone, en grille ; « Nouvelle zone » ouvre le formulaire de création ;
// la pastille « + tables » ouvre l'ajout de tables ; les réglages et la carte d'une zone s'ouvrent sous la grille.
function ZonesCard({
  zones,
  tables,
  fetcher,
  upload,
  base,
  run,
  onChange,
}: {
  zones: Zones;
  tables: Table[];
  fetcher: Fetcher;
  upload: Upload;
  base: string;
  run: Run;
  onChange: (z: Zones) => Promise<void>;
}) {
  const t = useT();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [settings, setSettings] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const call = (path: string, method: string, body?: unknown) =>
    run(async () => {
      await onChange((await fetcher(`${base}/tables/zones${path}`, { method, body })) as Zones);
    });
  const range = (f: string, x: string) => (f ? { from: Number(f), to: Number(x || f) } : {});
  const noZones = zones.zones.length === 0;
  const settingsZone = zones.zones.find((z) => z.id === settings);
  const editingZone = zones.zones.find((z) => z.id === editing);

  return (
    <Card
      title="Zones de tables"
      icon="grid"
      className="print:hidden"
      action={
        !creating && !noZones ? (
          <button type="button" onClick={() => setCreating(true)} className={button}>
            <Icon name="plus" className="h-4 w-4" /> {t("Nouvelle zone")}
          </button>
        ) : undefined
      }
    >
      <p className="text-sm text-stone-600">
        {t("Une zone = un groupe de tables avec sa carte, ses prix et ses horaires. Une table sans zone garde la carte normale.")}
      </p>
      {(creating || noZones) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            call("", "POST", { name, ...range(from, to) }).then((ok) => {
              if (!ok) return;
              setName("");
              setFrom("");
              setTo("");
              setCreating(false);
            });
          }}
          className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3"
        >
          <label className="text-sm">
            {t("Nom de la zone")}
            <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Rooftop")} className={`${input} mt-1 block !w-48`} />
          </label>
          <label className="text-sm">
            {t("Tables de")}
            <input type="number" min={1} value={from} onChange={(e) => setFrom(e.target.value)} placeholder="6" className={`${input} mt-1 block !w-20`} />
          </label>
          <label className="text-sm">
            {t("à")}
            <input type="number" min={1} value={to} onChange={(e) => setTo(e.target.value)} placeholder="10" className={`${input} mt-1 block !w-20`} />
          </label>
          <button className={button}>{t("Créer la zone")}</button>
          {!noZones && (
            <button type="button" onClick={() => setCreating(false)} className={buttonGhost}>
              {t("Annuler")}
            </button>
          )}
        </form>
      )}

      {!noZones && (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {zones.zones.map((zone) => {
            const numbers = tables.filter((x) => x.zoneId === zone.id).map((x) => x.number);
            const hidden = zone.items.filter((r) => r.hidden).length;
            const priced = zone.items.filter((r) => !r.hidden && r.extra !== 0).length;
            const open = settings === zone.id || editing === zone.id;
            return (
              <li key={zone.id} className={`flex flex-col gap-2 rounded-xl border p-3 ${open ? "border-emerald-400 ring-1 ring-emerald-200" : "border-stone-200"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 truncate font-semibold">{zone.name}</p>
                  <ZoneStatus zone={zone} />
                  <InlineRename
                    value={zone.name}
                    label={t("Nouveau nom de la zone")}
                    buttonLabel={t("Renommer")}
                    className={`${buttonGhost} !px-2 !py-1`}
                    onSave={(next) => call(`/${zone.id}`, "PATCH", { name: next })}
                  />
                  <button
                    type="button"
                    onClick={async () =>
                      (await askConfirm(t("Supprimer la zone {name} ? Ses tables restent, avec la carte et les prix normaux.", { name: zone.name }), t("Supprimer"), { destructive: true })) &&
                      call(`/${zone.id}`, "DELETE")
                    }
                    className={`${buttonGhost} !px-2 !py-1 text-red-700`}
                    title={t("Supprimer la zone")}
                  >
                    <Icon name="trash" className="h-4 w-4" />
                    <span className="sr-only">{t("Supprimer la zone")}</span>
                  </button>
                </div>
                <p className="text-xs text-stone-500">
                  {numbers.length ? t("{n} table(s)", { n: numbers.length }) : t("Aucune table dans cette zone")}
                  {" · "}
                  {hidden || priced ? t("{hidden} plat(s) retiré(s), {priced} prix changé(s)", { hidden, priced }) : t("Carte et prix normaux")}
                  {zone.waiterId && ` · ${t("Serveur : {name}", { name: zones.staff?.find((m) => m.id === zone.waiterId)?.name ?? "—" })}`}
                  {zone.services?.length ? ` · ${t("{n} service(s)", { n: zone.services.length })}` : ""}
                </p>
                <div className="flex flex-wrap gap-1">
                  {numbers.map((n) => (
                    <span key={n} className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-800">
                      {n}
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setAdding(adding === zone.id ? null : zone.id)}
                    aria-expanded={adding === zone.id}
                    className="rounded-md border border-dashed border-stone-300 px-1.5 py-0.5 text-xs font-semibold text-stone-600 hover:bg-stone-50"
                  >
                    {t("+ tables")}
                  </button>
                </div>
                {adding === zone.id && (
                  <AddRange
                    onAdd={(f, x) => call(`/${zone.id}`, "PATCH", range(f, x)).then((ok) => (ok && setAdding(null), ok))}
                    onCancel={() => setAdding(null)}
                  />
                )}
                <div className="mt-auto grid gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSettings(settings === zone.id ? null : zone.id);
                      setEditing(null);
                    }}
                    className={`${buttonGhost} ${settings === zone.id ? "border-emerald-500 bg-emerald-50" : ""}`}
                    aria-expanded={settings === zone.id}
                  >
                    <Icon name="sliders" className="h-4 w-4" /> {t("Service et ouverture")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(editing === zone.id ? null : zone.id);
                      setSettings(null);
                    }}
                    className={`${buttonGhost} ${editing === zone.id ? "border-emerald-500 bg-emerald-50" : ""}`}
                    aria-expanded={editing === zone.id}
                  >
                    <Icon name="menu" className="h-4 w-4" /> {t("Plats et prix")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {(settingsZone || editingZone) && (
        <div className="mt-4 rounded-xl border border-emerald-200 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold">
              {settingsZone ? t("Service et ouverture") : t("Plats et prix")} · {(settingsZone ?? editingZone)!.name}
            </p>
            <button
              type="button"
              onClick={() => {
                setSettings(null);
                setEditing(null);
              }}
              className={`${buttonGhost} !py-1`}
            >
              {t("Fermer")}
            </button>
          </div>
          {settingsZone && (
            <ZoneSettings key={settingsZone.id} zone={settingsZone} staff={zones.staff ?? []} upload={upload} call={(path, method, body) => call(`/${settingsZone.id}${path}`, method, body)} />
          )}
          {editingZone && (
            <ZoneMenu key={editingZone.id} zone={editingZone} menu={zones.menu} onSave={(items) => call(`/${editingZone.id}/items`, "PUT", { items }).then((ok) => ok && setEditing(null))} />
          )}
        </div>
      )}
    </Card>
  );
}

// Ranger d'un coup des tables dans la zone, par numéros (ex. 6 à 10).
// Renommer sur place : le bouton crayon ouvre un champ sous la ligne. Pas de window.prompt, que l'appli Android
// (WebView Capacitor) refuse (« prompt() is not supported », journal des erreurs du 30 décembre 2026).
function InlineRename({ value, label, buttonLabel, className, onSave }: { value: string; label: string; buttonLabel: string; className: string; onSave: (next: string) => Promise<boolean> }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null)
    return (
      <button type="button" onClick={() => setDraft(value)} className={className} title={buttonLabel} aria-label={buttonLabel}>
        <Icon name="edit" className="h-4 w-4" />
      </button>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const next = draft.trim();
        if (!next || next === value || (await onSave(next))) setDraft(null);
      }}
      className="flex basis-full flex-wrap items-center gap-2"
    >
      <input autoFocus required maxLength={40} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={label} placeholder={label} className={`${input} !w-48 py-1`} />
      <button type="submit" className={`${button} py-1`}>
        {t("Enregistrer")}
      </button>
      <button type="button" onClick={() => setDraft(null)} className={`${buttonGhost} py-1`}>
        {t("Annuler")}
      </button>
    </form>
  );
}

function AddRange({ onAdd, onCancel }: { onAdd: (from: string, to: string) => Promise<boolean>; onCancel: () => void }) {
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
      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2 text-xs text-stone-600"
    >
      {t("Tables de")}
      <input type="number" min={1} required autoFocus value={from} onChange={(e) => setFrom(e.target.value)} className={`${input} !w-14 !px-2 py-1`} aria-label={t("Première table")} />
      {t("à")}
      <input type="number" min={1} value={to} onChange={(e) => setTo(e.target.value)} className={`${input} !w-14 !px-2 py-1`} aria-label={t("Dernière table")} />
      <button className={`${button} !px-3 py-1`}>{t("Ajouter")}</button>
      <button type="button" onClick={onCancel} className={`${buttonGhost} py-1`}>
        {t("Annuler")}
      </button>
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
                    className={`${input} !w-24 py-1`}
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

// Ouverture réelle de la zone : ouverte, fermée (horaires ou restaurant fermé) ou hors service.
function ZoneStatus({ zone }: { zone: Zone }) {
  const t = useT();
  if (!zone.availability) return null;
  const until = zone.openUntil ? new Date(zone.openUntil).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : null;
  const label =
    zone.openMode === "CLOSED"
      ? t("Hors service")
      : zone.openMode === "OPEN"
        ? t("Ouverte à part")
        : zone.availability.open
          ? t("Ouverte")
          : t("Fermée");
  const tone = zone.availability.open ? "bg-emerald-100 text-emerald-800" : zone.openMode === "CLOSED" ? "bg-red-100 text-red-800" : "bg-stone-200 text-stone-700";
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`} title={zone.availability.reason ?? undefined}>
      {label}
      {until ? ` · ${t("jusqu'à {time}", { time: until })}` : ""}
    </span>
  );
}

// Réglages de service et d'ouverture d'une zone, et ses services (ajout, renommage, ordre, suppression).
function ZoneSettings({ zone, staff, upload, call }: { zone: Zone; staff: StaffMember[]; upload: Upload; call: (path: string, method: string, body?: unknown) => Promise<boolean> }) {
  const t = useT();
  const [mode, setMode] = useState<OpenMode>(zone.openMode ?? "FOLLOW");
  const [openFor, setOpenFor] = useState<"30m" | "1h" | "tomorrow" | "indefinite">("indefinite");
  const [hours, setHours] = useState<OpeningSlot[]>(zone.openingHours ?? []);
  const [ownHours, setOwnHours] = useState((zone.openingHours ?? []).length > 0);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  // Choix d'icône ouvert : « new » (service à ajouter) ou l'identifiant d'un service.
  const [picking, setPicking] = useState<string | null>(null);
  const [hint, setHint] = useState("");
  const services = zone.services ?? [];
  const patch = (body: Record<string, unknown>) => call("", "PATCH", body);
  const move = (i: number, d: number) => {
    const ids = services.map((s) => s.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void call("/services/order", "PUT", { ids });
  };
  const seg = (on: boolean) => `px-3 py-1.5 text-sm ${on ? "bg-emerald-600 font-semibold text-white" : "bg-surface text-stone-700 hover:bg-stone-50"}`;

  return (
    <div className="mt-3 space-y-4 rounded-xl border border-stone-200 bg-stone-50 p-3">
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <p className="text-xs font-bold uppercase text-stone-500">{t("Ce qui est mis en avant")}</p>
          <div className="mt-1 inline-flex overflow-hidden rounded-lg border border-stone-300" role="group" aria-label={t("Ce qui est mis en avant")}>
            <button type="button" aria-pressed={zone.focus !== "SERVICE"} onClick={() => patch({ focus: "MENU" })} className={seg(zone.focus !== "SERVICE")}>
              {t("La carte")}
            </button>
            <button type="button" aria-pressed={zone.focus === "SERVICE"} onClick={() => patch({ focus: "SERVICE" })} className={seg(zone.focus === "SERVICE")}>
              {t("Le service")}
            </button>
          </div>
          <p className="mt-1 text-xs text-stone-500">{t("La carte reste visible : le client peut toujours commander.")}</p>
        </div>
        <div>
          <p className="text-xs font-bold uppercase text-stone-500">{t("Taille du bouton « Appeler »")}</p>
          <div className="mt-1 inline-flex overflow-hidden rounded-lg border border-stone-300" role="group" aria-label={t("Taille du bouton « Appeler »")}>
            {(
              [
                ["SMALL", t("Petit")],
                ["MEDIUM", t("Moyen")],
                ["LARGE", t("Grand")],
              ] as const
            ).map(([size, label]) => (
              <button key={size} type="button" aria-pressed={(zone.bellSize ?? "SMALL") === size} onClick={() => patch({ bellSize: size })} className={seg((zone.bellSize ?? "SMALL") === size)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="block text-sm">
          <span className="text-xs font-bold uppercase text-stone-500">{t("Serveur de la zone")}</span>
          <select value={zone.waiterId ?? ""} onChange={(e) => patch({ waiterId: e.target.value || null })} className={`${input} mt-1`}>
            <option value="">{t("Toute l'équipe")}</option>
            {staff.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-stone-500">
            {staff.some((m) => m.role === "WAITER") ? t("Sans serveur : toute l'équipe est prévenue.") : t("Ajoutez vos serveurs dans Équipe (rôle Serveur / Serveuse).")}
          </span>
        </label>
      </div>

      <div className="rounded-lg border border-stone-200 bg-surface p-3">
        <p className="text-xs font-bold uppercase text-stone-500">{t("Ouverture de la zone")}</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <select value={mode} onChange={(e) => setMode(e.target.value as OpenMode)} aria-label={t("Ouverture de la zone")} className={`${input} w-auto`}>
            <option value="FOLLOW">{t("Suit le restaurant")}</option>
            <option value="CLOSED">{t("Hors service")}</option>
            <option value="OPEN">{t("Ouverte même si le restaurant est fermé")}</option>
          </select>
          {mode !== "FOLLOW" && (
            <select value={openFor} onChange={(e) => setOpenFor(e.target.value as typeof openFor)} aria-label={t("Pendant")} className={`${input} w-auto`}>
              <option value="30m">{t("30 minutes")}</option>
              <option value="1h">{t("1 heure")}</option>
              <option value="tomorrow">{t("Jusqu'à demain matin")}</option>
              <option value="indefinite">{t("Jusqu'à nouvel ordre")}</option>
            </select>
          )}
          <button type="button" onClick={() => patch({ openMode: mode, openFor })} className={button}>
            {t("Appliquer")}
          </button>
        </div>
        <p className="mt-1 text-xs text-stone-500">{t("Zone fermée : ni commande ni appel depuis ses tables. Après la durée choisie, la zone suit de nouveau le restaurant.")}</p>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={ownHours}
            onChange={(e) => {
              setOwnHours(e.target.checked);
              if (!e.target.checked) {
                setHours([]);
                void patch({ openingHours: [] });
              }
            }}
            className="h-4 w-4"
          />
          {t("Horaires propres à la zone (ex. bar ouvert plus tard)")}
        </label>
        {ownHours && (
          <div className="mt-2 space-y-2">
            <OpeningHoursEditor hours={hours} onChange={setHours} />
            <button type="button" onClick={() => patch({ openingHours: hours })} className={buttonGhost}>
              {t("Enregistrer les horaires de la zone")}
            </button>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-stone-200 bg-surface p-3">
        <p className="text-xs font-bold uppercase text-stone-500">{t("Services de la zone")}</p>
        <p className="mt-1 text-xs text-stone-500">{t("Toujours proposés en plus : appeler le serveur, l'addition, autre demande.")}</p>
        {services.length > 0 && (
          <ul className="mt-2 divide-y divide-stone-100">
            {services.map((sv, i) => (
              <li key={sv.id} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => setPicking(picking === sv.id ? null : sv.id)}
                  aria-expanded={picking === sv.id}
                  aria-label={t("Changer l'icône de {name}", { name: sv.name })}
                  title={t("Changer l'icône")}
                  className="overflow-hidden rounded-lg border border-stone-300 hover:border-emerald-600"
                >
                  <ServiceIcon icon={sv.icon} size="h-9 w-9 text-lg" />
                </button>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{sv.name}</span>
                  {sv.hint && <span className="text-stone-500"> · {sv.hint}</span>}
                </span>
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={`${buttonGhost} px-2 py-1`} aria-label={t("Monter {name}", { name: sv.name })}>
                  ↑
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === services.length - 1} className={`${buttonGhost} px-2 py-1`} aria-label={t("Descendre {name}", { name: sv.name })}>
                  ↓
                </button>
                <InlineRename
                  value={sv.name}
                  label={t("Nouveau nom du service")}
                  buttonLabel={t("Renommer {name}", { name: sv.name })}
                  className={`${buttonGhost} px-2 py-1`}
                  onSave={(next) => call(`/services/${sv.id}`, "PATCH", { name: next })}
                />
                <button
                  type="button"
                  onClick={async () => (await askConfirm(t("Retirer le service {name} ?", { name: sv.name }), t("Retirer"), { destructive: true })) && call(`/services/${sv.id}`, "DELETE")}
                  className={`${buttonGhost} px-2 py-1 text-red-700`}
                  aria-label={t("Retirer {name}", { name: sv.name })}
                >
                  <Icon name="trash" className="h-4 w-4" />
                </button>
                {picking === sv.id && (
                  <ServiceIconPicker
                    value={sv.icon}
                    upload={upload}
                    onPick={(next) => void call(`/services/${sv.id}`, "PATCH", { icon: next }).then((ok) => ok && setPicking(null))}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            call("/services", "POST", { name, icon, hint }).then((ok) => {
              if (!ok) return;
              setName("");
              setIcon("");
              setHint("");
              setPicking(null);
            });
          }}
          className="mt-2 flex flex-wrap items-end gap-2"
        >
          <div className="text-sm">
            {t("Icône")}
            <button
              type="button"
              onClick={() => setPicking(picking === "new" ? null : "new")}
              aria-expanded={picking === "new"}
              aria-label={t("Choisir une icône")}
              className="mt-1 flex items-center gap-2 rounded-lg border border-stone-300 bg-surface px-3 py-1.5 hover:border-emerald-600"
            >
              <ServiceIcon icon={icon} size="h-7 w-7 rounded-md text-lg" /> {t("Choisir")}
            </button>
          </div>
          <label className="text-sm">
            {t("Service")}
            <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Glaçons")} className={`${input} mt-1 w-40`} />
          </label>
          <label className="text-sm">
            {t("Petite phrase (facultatif)")}
            <input maxLength={60} value={hint} onChange={(e) => setHint(e.target.value)} placeholder={t("Un seau de glaçons")} className={`${input} mt-1 w-56`} />
          </label>
          <button className={button}>{t("Ajouter un service")}</button>
          {picking === "new" && (
            <ServiceIconPicker
              value={icon}
              upload={upload}
              onPick={(next) => {
                setIcon(next);
                setPicking(null);
              }}
            />
          )}
        </form>
      </div>
    </div>
  );
}
