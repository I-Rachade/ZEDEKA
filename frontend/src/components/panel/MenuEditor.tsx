"use client";

import { hasServeRule, serveLabel } from "@/lib/menuHours";
import { useEffect, useRef, useState } from "react";
import { fcfa } from "@/lib/api";
import type { AdminMenuItem, AdminOption } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { button, buttonGhost, Card, ErrorNote, input } from "./ui";
import { photoName, THUMB_SIDE, thumbOf } from "@/lib/media";
import MenuOrder from "./MenuOrder";

// Gestion de la carte (plats, photos, variantes, choix, suppléments, stock), partagée par l'admin et l'espace restaurant.

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;
type Fetcher = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;
export type Upload = (photo: Blob, query?: string) => Promise<string>; // query : « ?thumbOf=<nom> » pour la vignette d'une photo
const text = (v: FormDataEntryValue | null) => (v === null ? "" : String(v).trim());

// Réduit la photo avant l'envoi (1280 px au plus, WebP) : une photo de téléphone de plusieurs Mo devient
// ~140 ko (~200 ko en JPEG), envoyée vite même sur une connexion lente. Les navigateurs qui ne savent pas produire
// du WebP (anciens iPhone : ils rendent alors un PNG) envoient du JPEG. Si le navigateur ne sait pas lire la photo,
// elle part telle quelle.
const MAX_SIDE = 1280;
// Vignettes acceptées par l'API (routes/menuImages.ts).
const SMALL_TYPES = new Set(["image/webp", "image/jpeg"]);
export async function shrink(file: Blob, maxSide = MAX_SIDE): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // fond blanc pour les PNG transparents
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const encode = (type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    const webp = await encode("image/webp", 0.8);
    if (webp?.type === "image/webp") return webp;
    return (await encode("image/jpeg", 0.82)) ?? file;
  } catch {
    return file;
  }
}

// Photos envoyées avant les vignettes : à l'ouverture de la carte (espace restaurant ou admin), chaque photo Zedeka
// sans vignette est relue, réduite et sa vignette envoyée, une à une, sans gêner l'écran. Les clients reçoivent
// ensuite la vignette légère dans la liste des plats (au plus une heure plus tard, le temps du cache).
const backfilled = new Set<string>();
function useThumbBackfill(items: AdminMenuItem[], upload: Upload) {
  const photos = items.map((i) => i.imageUrl).filter((u): u is string => !!u && /\.(jpg|webp)$/.test(photoName(u) ?? ""));
  const key = photos.join(" ");
  useEffect(() => {
    let stop = false;
    (async () => {
      for (const url of photos) {
        if (stop) return;
        if (backfilled.has(url)) continue;
        backfilled.add(url);
        try {
          const probe = await fetch(thumbOf(url), { method: "HEAD", cache: "no-store" });
          if (probe.headers.get("X-Thumb") !== "missing") continue;
          const full = await (await fetch(url)).blob();
          const small = await shrink(full, THUMB_SIDE);
          if (SMALL_TYPES.has(small.type) && small !== full) await upload(small, `?thumbOf=${photoName(url)}`);
        } catch {
          // réseau coupé ou photo illisible : on réessaiera à la prochaine ouverture
          backfilled.delete(url);
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancé quand la liste des photos change
  }, [key]);
}

// Labels selon ce qu'on envoie : photo d'un plat ou logo du restaurant.
const LABELS = {
  photo: { alt: "Photo du plat", none: "Sans photo", busy: "Envoi de la photo…", change: "Changer la photo", add: "Ajouter une photo", link: "Lien de la photo (https://…)" },
  logo: { alt: "Logo du restaurant", none: "Sans logo", busy: "Envoi du logo…", change: "Changer le logo", add: "Ajouter un logo", link: "Lien du logo (https://…)" },
} as const;

// Photo d'un plat ou logo d'un restaurant : depuis le téléphone (appareil photo ou galerie) ou l'ordinateur,
// ou un lien en secours. Le lien obtenu part avec le formulaire, dans le champ caché `name` (« imageUrl » par défaut).
export function PhotoField({
  initial,
  upload,
  onBusy,
  name = "imageUrl",
  kind = "photo",
  disabled = false,
  className = "sm:col-span-4",
}: {
  initial: string | null;
  upload: Upload;
  onBusy?: (busy: boolean) => void;
  name?: string;
  kind?: keyof typeof LABELS;
  disabled?: boolean;
  className?: string;
}) {
  const [url, setUrl] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLink, setShowLink] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const t = useT();
  const l = LABELS[kind];
  const logo = kind === "logo";

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    onBusy?.(true);
    try {
      // Un logo s'affiche petit : 512 px suffisent.
      const photo = await upload(await shrink(file, logo ? 512 : MAX_SIDE));
      // Photo de plat : vignette légère pour les listes de la carte (le client télécharge ~30 ko au lieu de ~200 ko
      // par plat). Facultative : en cas d'échec, la photo entière s'affiche à sa place.
      const photoFile = logo ? null : photoName(photo);
      if (photoFile && /\.(jpg|webp)$/.test(photoFile)) {
        const small = await shrink(file, THUMB_SIDE);
        if (SMALL_TYPES.has(small.type)) await upload(small, `?thumbOf=${photoFile}`).catch(() => {});
      }
      setUrl(photo);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Envoi impossible"));
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const shape = logo ? "rounded-full" : "rounded-lg";
  return (
    <div className={`space-y-2 ${className}`}>
      <input type="hidden" name={name} value={url} />
      <div className="flex flex-wrap items-center gap-3">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- image fournie par le restaurant
          <img src={url} alt={t(l.alt)} className={`h-16 w-16 shrink-0 object-cover ${shape}`} />
        ) : (
          <div className={`grid h-16 w-16 shrink-0 place-items-center border border-dashed border-stone-300 bg-stone-50 text-[11px] text-stone-400 ${shape}`}>{t(l.none)}</div>
        )}
        {!disabled && (
          <>
            <label className={`${buttonGhost} cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
              {busy ? t(l.busy) : url ? t(l.change) : t(l.add)}
              <input ref={fileInput} type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
            </label>
            {url && !busy && (
              <button type="button" onClick={() => setUrl("")} className="text-sm text-red-700">
                {t("Retirer")}
              </button>
            )}
            {!showLink && (
              <button type="button" onClick={() => setShowLink(true)} className="text-sm text-stone-500 underline">
                {t("ou coller un lien")}
              </button>
            )}
          </>
        )}
      </div>
      {logo && !disabled && (
        // Le logo s'affiche en carré ou en rond (coins coupés) et l'envoi le réduit à 512 px.
        <p className="text-xs text-stone-500">{t("Format conseillé : carré, 512 × 512 px (PNG ou JPG). Gardez le dessin au centre avec une marge : le logo s'affiche aussi en rond.")}</p>
      )}
      {showLink && !disabled && <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t(l.link)} className={`${input} w-full`} />}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

// Petite photo d'un supplément (boisson, accompagnement, épice) : un carré à toucher pour en envoyer une, enregistrée
// tout de suite. Pas de vignette à part : la photo est déjà réduite à l'envoi et s'affiche petite.
function AddonPhoto({ addon, upload, save }: { addon: AdminOption; upload: Upload; save: (imageUrl: string | null) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await save(await upload(await shrink(file, THUMB_SIDE * 2)));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Envoi impossible"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex items-center gap-1">
      <label className={`cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`} title={addon.imageUrl ? t("Changer la photo") : t("Ajouter une photo")}>
        {addon.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant
          <img src={addon.imageUrl} alt={t("Photo : {name}", { name: addon.name })} className="h-10 w-10 rounded-lg object-cover" />
        ) : (
          <span className="grid h-10 w-10 place-items-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-[10px] text-stone-400">
            {busy ? "…" : t("Photo")}
          </span>
        )}
        <input type="file" accept="image/*" className="sr-only" aria-label={t("Photo de « {name} »", { name: addon.name })} disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {addon.imageUrl && !busy && (
        <button type="button" onClick={() => save(null)} className="text-xs text-red-700" aria-label={t("Retirer la photo de « {name} »", { name: addon.name })}>
          ×
        </button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

// Règle d'une rubrique de suppléments pour un plat, telle que montrée dans le back-office.
type Rule = { required: boolean; multiple: boolean; min: string; max: string };
function rulesOf(item: AdminMenuItem): Record<string, Rule> {
  const out: Record<string, Rule> = {};
  for (const l of item.choiceLimits ?? []) {
    // Au plus 1 : un seul choix (obligatoire si au moins 1) ; sinon plusieurs, obligatoire dès qu'il en faut au moins 1.
    if (l.max === 1) out[l.group] = { required: l.min >= 1, multiple: false, min: "", max: "" };
    else out[l.group] = { required: l.min >= 1, multiple: true, min: l.min > 1 ? String(l.min) : "", max: l.max ? String(l.max) : "" };
  }
  for (const g of item.requiredGroups ?? []) out[g] = { required: true, multiple: false, min: "", max: "" };
  return out;
}

function ItemOptions({ item, addons, run, reload, fetcher }: { item: AdminMenuItem; addons: AdminOption[]; run: Run; reload: () => Promise<void>; fetcher: Fetcher }) {
  const [variants, setVariants] = useState(item.variants.map((v) => ({ name: v.name, price: String(v.price) })));
  // Les suppléments « tous les plats » ne sont pas liés au plat : on ne les renvoie pas avec la liste cochée.
  const [addonIds, setAddonIds] = useState(item.addons.map((a) => a.id).filter((id) => !addons.find((x) => x.id === id)?.allItems));
  // Questions sans prix : obligatoire ou facultative, une seule réponse ou plusieurs (au plus max, vide : sans limite).
  const [groups, setGroups] = useState(
    (item.options ?? []).map((g) => ({ name: g.name, values: g.values.join(", "), optional: !!g.optional, multiple: !!g.multiple, max: g.max ? String(g.max) : "", off: g.off ?? [] })),
  );
  type Group = (typeof groups)[number];
  const valuesOf = (g: Group) => [...new Set(g.values.split(",").map((v) => v.trim()).filter(Boolean))];
  const saveChoices = (gs: Group[]) =>
    run(async () => {
      const options = gs
        .filter((g) => g.name.trim())
        .map((g) => {
          const values = valuesOf(g);
          return {
            name: g.name.trim(),
            values,
            optional: g.optional,
            multiple: g.multiple,
            max: g.multiple && Number(g.max) > 0 ? Number(g.max) : null,
            off: g.off.filter((v) => values.includes(v)),
          };
        });
      await fetcher(`/items/${item.id}`, { method: "PATCH", body: { options } });
      await reload();
    });
  // « Épuisé » sur une réponse (ex. plus de khom blanc) : enregistré tout de suite, comme le bouton Épuisé du plat.
  const toggleOff = (i: number, v: string) => {
    const next = groups.map((g, j) => (j === i ? { ...g, off: g.off.includes(v) ? g.off.filter((x) => x !== v) : [...g.off, v] } : g));
    setGroups(next);
    void saveChoices(next);
  };
  // Règles de chaque rubrique de suppléments, gardées en texte pendant la saisie. Rangées en base comme avant :
  // obligatoire et un seul choix → requiredGroups ; le reste → choiceLimits (au moins, au plus).
  const [rules, setRules] = useState<Record<string, Rule>>(() => rulesOf(item));
  const ruleOf = (g: string): Rule => rules[g] ?? { required: false, multiple: true, min: "", max: "" };
  const setRule = (g: string, patch: Partial<Rule>) => setRules((rs) => ({ ...rs, [g]: { ...ruleOf(g), ...patch } }));
  const saveRules = () =>
    run(async () => {
      const requiredGroups: string[] = [];
      const choiceLimits: { group: string; min: number; max: number | null }[] = [];
      for (const g of offered) {
        const r = ruleOf(g);
        const max = Number(r.max) || null;
        if (!r.multiple) {
          if (r.required) requiredGroups.push(g);
          else choiceLimits.push({ group: g, min: 0, max: 1 });
        } else {
          const min = r.required ? Math.max(1, Number(r.min) || 1) : 0;
          if (min || max) choiceLimits.push({ group: g, min, max: max !== null && max < min ? min : max });
        }
      }
      await fetcher(`/items/${item.id}`, { method: "PATCH", body: { requiredGroups, choiceLimits } });
      await reload();
    });
  // Rubriques des suppléments proposés sur ce plat : chacune peut devenir obligatoire.
  const offered = [
    ...new Set(
      addons
        .filter((a) => a.allItems || addonIds.includes(a.id))
        .map((a) => a.group?.trim())
        .filter((g): g is string => !!g),
    ),
  ];
  const t = useT();

  return (
    <div className="mt-2 space-y-3 rounded-lg bg-stone-50 p-3 text-sm">
      <div className="space-y-2">
        <p className="font-medium">
          {t("Choix du client")} <span className="font-normal text-stone-500">{t("(sans changement de prix, ex. Sauce : Arachide, Tomate)")}</span>
        </p>
        {groups.map((g, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <input
              value={g.name}
              onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
              placeholder={t("Question (ex. Sauce)")}
              aria-label={t("Question")}
              className={`${input} w-36`}
            />
            <input
              value={g.values}
              onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, values: e.target.value } : x)))}
              placeholder={t("Réponses séparées par des virgules")}
              aria-label={t("Réponses")}
              className={`${input} min-w-0 flex-1`}
            />
            <select
              value={g.optional ? "optional" : "required"}
              onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, optional: e.target.value === "optional" } : x)))}
              aria-label={t("Obligatoire ou facultatif")}
              className={`${input} w-auto`}
            >
              <option value="required">{t("Obligatoire")}</option>
              <option value="optional">{t("Facultatif")}</option>
            </select>
            <select
              value={g.multiple ? "multiple" : "single"}
              onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, multiple: e.target.value === "multiple" } : x)))}
              aria-label={t("Un seul choix ou plusieurs")}
              className={`${input} w-auto`}
            >
              <option value="single">{t("Un seul choix")}</option>
              <option value="multiple">{t("Plusieurs choix")}</option>
            </select>
            {g.multiple && (
              <label className="flex items-center gap-1">
                {t("au plus")}
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={g.max}
                  onChange={(e) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, max: e.target.value } : x)))}
                  placeholder="—"
                  className={`${input} w-16`}
                />
              </label>
            )}
            <button type="button" onClick={() => setGroups((gs) => gs.filter((_, j) => j !== i))} className="px-2 text-red-700" aria-label={t("Supprimer le choix")}>
              ×
            </button>
            {valuesOf(g).length > 0 && (
              <div className="flex w-full flex-wrap items-center gap-1">
                <span className="text-xs text-stone-500">{t("Touchez une réponse pour la mettre épuisée :")}</span>
                {valuesOf(g).map((v) => {
                  const off = g.off.includes(v);
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => toggleOff(i, v)}
                      aria-pressed={off}
                      className={`rounded-full border px-2 py-0.5 text-xs ${off ? "border-stone-300 bg-stone-200 text-stone-500 line-through" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}
                    >
                      {v} · {off ? t("Épuisé") : t("Disponible")}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        <div className="flex gap-2">
          {groups.length < 5 && (
            <button type="button" onClick={() => setGroups((gs) => [...gs, { name: "", values: "", optional: false, multiple: false, max: "", off: [] }])} className={buttonGhost}>
              {t("+ Choix")}
            </button>
          )}
          <button
            type="button"
            onClick={() => saveChoices(groups)}
            className={button}
          >
            {t("Enregistrer les choix")}
          </button>
        </div>
      </div>

      <div className="space-y-2 border-t border-stone-200 pt-3">
        <p className="font-medium">{t("Variantes")} {variants.length === 0 && <span className="font-normal text-stone-500">{t("(aucune : prix unique)")}</span>}</p>
        {variants.map((v, i) => (
          <div key={i} className="flex gap-2">
            <input
              value={v.name}
              onChange={(e) => setVariants((vs) => vs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
              placeholder={t("Nom (ex. Grande portion)")}
              className={`${input} flex-1`}
            />
            <input
              value={v.price}
              type="number"
              min={0}
              step={50}
              onChange={(e) => setVariants((vs) => vs.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))}
              className={`${input} w-28`}
              aria-label={t("Prix")}
            />
            <button type="button" onClick={() => setVariants((vs) => vs.filter((_, j) => j !== i))} className="px-2 text-red-700" aria-label={t("Supprimer la variante")}>
              ×
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <button type="button" onClick={() => setVariants((vs) => [...vs, { name: "", price: String(item.price) }])} className={buttonGhost}>
            {t("+ Variante")}
          </button>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await fetcher(`/items/${item.id}/variants`, {
                  method: "PUT",
                  body: { variants: variants.filter((v) => v.name.trim()).map((v) => ({ name: v.name.trim(), price: Number(v.price) })) },
                });
                await reload();
              })
            }
            className={button}
          >
            {t("Enregistrer les variantes")}
          </button>
        </div>
      </div>

      <div className="space-y-1 border-t border-stone-200 pt-3">
        <p className="font-medium">{t("Suppléments proposés")}</p>
        {addons.length === 0 ? (
          <p className="text-stone-500">{t("Créez d'abord des suppléments plus bas.")}</p>
        ) : (
          addons.map((a) => (
            <label key={a.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                // « Tous les plats » : déjà proposé ici, on le change dans la liste des suppléments.
                disabled={a.allItems}
                checked={a.allItems || addonIds.includes(a.id)}
                onChange={(e) => {
                  const next = e.target.checked ? [...addonIds, a.id] : addonIds.filter((x) => x !== a.id);
                  setAddonIds(next);
                  run(async () => {
                    await fetcher(`/items/${item.id}/addons`, { method: "PUT", body: { addonIds: next } });
                    await reload();
                  });
                }}
              />
              {a.group ? `${a.group} · ` : ""}
              {a.name} (+ {fcfa(a.price)})
              {a.allItems && <span className="text-stone-500">{t("(tous les plats)")}</span>}
            </label>
          ))
        )}
      </div>

      {offered.length > 0 && (
        <div className="space-y-2 border-t border-stone-200 pt-3">
          <p className="font-medium">
            {t("Règles des rubriques")} <span className="font-normal text-stone-500">{t("(pour chaque rubrique : obligatoire ou facultative, un seul choix ou plusieurs)")}</span>
          </p>
          {offered.map((g) => {
            const r = ruleOf(g);
            return (
              <div key={g} className="flex flex-wrap items-center gap-2">
                <span className="min-w-32 flex-1 font-medium">{g}</span>
                <select
                  value={r.required ? "required" : "optional"}
                  onChange={(e) => setRule(g, { required: e.target.value === "required" })}
                  aria-label={t("{name} : obligatoire ou facultatif", { name: g })}
                  className={`${input} w-auto`}
                >
                  <option value="required">{t("Obligatoire")}</option>
                  <option value="optional">{t("Facultatif")}</option>
                </select>
                <select
                  value={r.multiple ? "multiple" : "single"}
                  onChange={(e) => setRule(g, { multiple: e.target.value === "multiple" })}
                  aria-label={t("{name} : un seul choix ou plusieurs", { name: g })}
                  className={`${input} w-auto`}
                >
                  <option value="single">{t("Un seul choix")}</option>
                  <option value="multiple">{t("Plusieurs choix")}</option>
                </select>
                {r.multiple && r.required && (
                  <label className="flex items-center gap-1">
                    {t("au moins")}
                    <input type="number" min={1} max={30} value={r.min} onChange={(e) => setRule(g, { min: e.target.value })} placeholder="1" className={`${input} w-16`} />
                  </label>
                )}
                {r.multiple && (
                  <label className="flex items-center gap-1">
                    {t("au plus")}
                    <input type="number" min={1} max={30} value={r.max} onChange={(e) => setRule(g, { max: e.target.value })} placeholder="—" className={`${input} w-16`} />
                  </label>
                )}
              </div>
            );
          })}
          <button type="button" onClick={saveRules} className={button}>
            {t("Enregistrer les règles")}
          </button>
        </div>
      )}
    </div>
  );
}

// Case « sur place uniquement » : le plat (vin, etc.) ne se commande qu'à table, depuis le QR code.
function OnSiteField({ defaultChecked = false }: { defaultChecked?: boolean }) {
  const t = useT();
  return (
    <label className="flex items-start gap-2 text-sm sm:col-span-4">
      <input name="onSiteOnly" type="checkbox" defaultChecked={defaultChecked} className="mt-0.5 h-4 w-4" />
      <span>
        <strong>{t("Sur place uniquement")}</strong>
        <span className="block text-stone-500">{t("Seul un client assis à table (QR code) peut le commander. Caché en livraison et à emporter.")}</span>
      </span>
    </label>
  );
}

// Menu du jour : jours et heures où le plat est servi (heure de Lomé), et « Plat du jour » en tête de la carte.
const WEEK = [
  { day: 1, label: "Lun" },
  { day: 2, label: "Mar" },
  { day: 3, label: "Mer" },
  { day: 4, label: "Jeu" },
  { day: 5, label: "Ven" },
  { day: 6, label: "Sam" },
  { day: 0, label: "Dim" },
];
function ServeField({ item }: { item: AdminMenuItem }) {
  const t = useT();
  const days = (item.serveDays ?? "").split(",").filter(Boolean).map(Number);
  return (
    <fieldset className="space-y-2 rounded-lg border border-stone-200 p-3 text-sm sm:col-span-4">
      <legend className="px-1 font-medium">{t("Menu du jour")}</legend>
      <p className="text-stone-500">{t("Aucun jour coché : servi tous les jours. Heures vides : toute la journée.")}</p>
      <div className="flex flex-wrap gap-2">
        {WEEK.map((d) => (
          <label key={d.day} className="flex items-center gap-1 rounded-full border border-stone-200 px-2.5 py-1">
            <input type="checkbox" name="serveDays" value={d.day} defaultChecked={days.includes(d.day)} className="h-4 w-4" />
            {t(d.label)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-2">
          {t("Servi de")}
          <input type="time" name="serveFrom" defaultValue={item.serveFrom ?? ""} className={input} />
        </label>
        <label className="flex items-center gap-2">
          {t("à")}
          <input type="time" name="serveUntil" defaultValue={item.serveUntil ?? ""} className={input} />
        </label>
      </div>
      <label className="flex items-start gap-2">
        <input name="dishOfDay" type="checkbox" defaultChecked={!!item.dishOfDay} className="mt-0.5 h-4 w-4" />
        <span>
          <strong>{t("Plat du jour")}</strong>
          <span className="block text-stone-500">{t("Mis en tête de la carte les jours où il est servi.")}</span>
        </span>
      </label>
    </fieldset>
  );
}
const serveBody = (f: FormData) => ({
  serveDays: f
    .getAll("serveDays")
    .map(String)
    .sort()
    .join(","),
  serveFrom: text(f.get("serveFrom")) || null,
  serveUntil: text(f.get("serveUntil")) || null,
  dishOfDay: f.get("dishOfDay") === "on",
});

function ItemRow({ item, addons, run, reload, fetcher, upload }: { item: AdminMenuItem; addons: AdminOption[]; run: Run; reload: () => Promise<void>; fetcher: Fetcher; upload: Upload }) {
  const [mode, setMode] = useState<"view" | "edit" | "options">("view");
  const [uploading, setUploading] = useState(false);
  const t = useT();
  const save = (body: Partial<AdminMenuItem>) =>
    run(async () => {
      await fetcher(`/items/${item.id}`, { method: "PATCH", body });
      await reload();
    });
  // « Épuisé » / « Disponible » : le plat change d'aspect dès le geste ; revient si le serveur refuse.
  const [availableNow, setAvailableNow] = useState<boolean | null>(null);
  const available = availableNow ?? item.available;
  const toggleAvailable = async () => {
    setAvailableNow(!available);
    await save({ available: !available });
    setAvailableNow(null);
  };

  if (mode === "edit") {
    // Photos en plus déjà enregistrées, et une place libre pour en ajouter une (4 au plus).
    const extras = item.imageUrls ?? [];
    const extraSlots = extras.length < 4 ? [...extras, ""] : extras;
    return (
      <li className="col-span-full rounded-xl border border-stone-200 bg-surface p-3">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const stock = text(f.get("stock"));
            const ok = await save({
              category: text(f.get("category")),
              name: text(f.get("name")),
              description: text(f.get("description")) || null,
              price: Number(f.get("price")),
              imageUrl: text(f.get("imageUrl")) || null,
              imageUrls: f.getAll("imageUrls").map(text).filter(Boolean),
              stock: stock === "" ? null : Number(stock),
              onSiteOnly: f.get("onSiteOnly") === "on",
              ...serveBody(f),
              unitName: text(f.get("unitName")) || null,
              minUnits: Math.max(1, Number(f.get("minUnits")) || 1),
            });
            if (ok) setMode("view");
          }}
          className="grid gap-2 sm:grid-cols-4"
        >
          <input name="category" defaultValue={item.category} required className={input} />
          <input name="name" defaultValue={item.name} required className={input} />
          <input name="description" defaultValue={item.description ?? ""} placeholder={t("Description")} className={input} />
          <input name="price" type="number" min={0} step={50} defaultValue={item.price} required className={input} />
          <PhotoField initial={item.imageUrl} upload={upload} onBusy={setUploading} />
          <div className="space-y-2 sm:col-span-4">
            <p className="text-sm font-medium">{t("Autres photos (facultatif, 4 au plus)")}</p>
            {extraSlots.map((url, i) => (
              <PhotoField key={`${i}-${url}`} name="imageUrls" initial={url || null} upload={upload} onBusy={setUploading} />
            ))}
          </div>
          <label className="text-sm sm:col-span-2">
            {t("Stock (laisser vide si illimité)")}
            <input name="stock" type="number" min={0} step={1} defaultValue={item.stock ?? ""} placeholder={t("Illimité")} className={`${input} mt-1 w-full`} />
          </label>
          <OnSiteField defaultChecked={!!item.onSiteOnly} />
          <ServeField item={item} />
          {/* Plat à composer (ex. khom) : le client choisit le nombre de pièces ; le prix ci-dessus est celui d'une pièce. */}
          <label className="text-sm sm:col-span-2">
            {t("Pièce choisie en nombre (ex. boule ; vide : plat normal)")}
            <input name="unitName" maxLength={30} defaultValue={item.unitName ?? ""} placeholder={t("boule")} className={`${input} mt-1 w-full`} />
          </label>
          <label className="text-sm sm:col-span-2">
            {t("Minimum de pièces par plat")}
            <input name="minUnits" type="number" min={1} max={50} step={1} defaultValue={item.minUnits ?? 1} className={`${input} mt-1 w-full`} />
          </label>
          <div className="flex gap-2 sm:col-span-4">
            <button className={button} disabled={uploading}>
              {t("Enregistrer")}
            </button>
            <button type="button" onClick={() => setMode("view")} className={buttonGhost}>
              {t("Annuler")}
            </button>
          </div>
        </form>
      </li>
    );
  }

  // Plat en carte : grande image (ou un emplacement « + photo »), puis un interrupteur « Disponible » à la place
  // du bouton « Épuisé » (écran validé le 25/12).
  return (
    <li className={`overflow-hidden rounded-xl border border-stone-200 bg-surface ${mode === "options" ? "col-span-full" : ""}`}>
      <div className={available ? "" : "opacity-50"}>
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant
          <img src={thumbOf(item.imageUrl)} alt={t("Photo : {name}", { name: item.name })} loading="lazy" decoding="async" className="aspect-[16/9] w-full object-cover" />
        ) : (
          <button type="button" onClick={() => setMode("edit")} className="grid h-24 w-full place-items-center border-b border-dashed border-amber-300 bg-amber-50 text-sm font-semibold text-amber-800">
            {t("+ photo")}
          </button>
        )}
        <div className="p-3">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold">{item.name}</p>
            <p className="shrink-0 font-bold tabular-nums">{fcfa(item.price)}</p>
          </div>
          <p className="text-[13px] text-stone-500">
            {item.category}
            {item.variants.length > 0 && ` · ${t("{n} variante(s)", { n: item.variants.length })}`}
            {item.addons.length > 0 && ` · ${t("{n} supplément(s)", { n: item.addons.length })}`}
            {(item.options?.length ?? 0) > 0 && ` · ${t("{n} choix", { n: item.options!.length })}`}
            {(item.imageUrls?.length ?? 0) > 0 && ` · ${t("{n} photo(s) en plus", { n: item.imageUrls!.length })}`}
            {item.stock != null && ` · ${item.stock === 0 ? t("stock épuisé") : t("stock : {n}", { n: item.stock })}`}
          </p>
          {item.onSiteOnly && <span className="mt-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800">{t("Sur place uniquement")}</span>}
          {item.dishOfDay && <span className="ml-1 mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{t("Plat du jour")}</span>}
          {hasServeRule(item) && (
            <span className="ml-1 mt-1 inline-block rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">
              {t("Servi {when}", { when: serveLabel({ serveDays: item.serveDays ?? "", serveFrom: item.serveFrom ?? null, serveUntil: item.serveUntil ?? null }) })}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-stone-100 px-3 py-2">
        <button type="button" role="switch" aria-checked={available} onClick={toggleAvailable} className="flex flex-1 items-center gap-2 text-sm font-medium">
          <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${available ? "bg-emerald-600" : "bg-stone-300"}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${available ? "left-[22px]" : "left-0.5"}`} />
          </span>
          {available ? t("Disponible") : t("Épuisé")}
        </button>
        <button onClick={() => setMode(mode === "options" ? "view" : "options")} className="rounded-md px-2 py-1 text-sm font-semibold text-stone-600 hover:bg-stone-100">
          {t("Options")}
        </button>
        <button onClick={() => setMode("edit")} className="rounded-md px-2 py-1 text-sm font-semibold text-emerald-700 hover:bg-emerald-50">
          {t("Modifier")}
        </button>
      </div>
      {mode === "options" && <div className="px-3 pb-3"><ItemOptions item={item} addons={addons} run={run} reload={reload} fetcher={fetcher} /></div>}
    </li>
  );
}

export default function MenuEditor({
  items,
  addons,
  fetcher,
  upload,
  base,
  run,
  error,
  reload,
}: {
  items: AdminMenuItem[];
  addons: AdminOption[];
  fetcher: Fetcher;
  upload: (path: string, photo: Blob) => Promise<string>; // envoi d'une photo de plat (adminUploadImage, restaurantUploadImage)
  base: string; // préfixe des créations : « /restaurants/:id » pour l'admin, « » pour le restaurant
  run: Run;
  error: string | null;
  reload: () => Promise<void>;
}) {
  const withoutPhoto = items.filter((i) => !i.imageUrl).length;
  const t = useT();
  const uploadImage: Upload = (photo, query = "") => upload(`${base}/images${query}`, photo);
  useThumbBackfill(items, uploadImage);
  const [uploading, setUploading] = useState(false);
  const [newForm, setNewForm] = useState(0); // remet à zéro la photo après l'ajout d'un plat
  const [pending, setPending] = useState<string | null>(null); // article ajouté, en attente de vérification
  // « Ajouter un plat » ouvre une fenêtre au lieu du long formulaire en bas de page (écran validé le 25/12) ; elle
  // reste ouverte après l'ajout pour enchaîner plusieurs plats.
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  // Filtres en haut : tout, une rubrique, ou les plats sans photo (écran validé le 25/12).
  const [filter, setFilter] = useState<string>("");
  const categories = [...new Set(items.map((i) => i.category))];
  const NO_PHOTO = "\u0000sans-photo";
  const shown = items.filter((i) => !filter || (filter === NO_PHOTO ? !i.imageUrl : i.category === filter));
  const chip = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-ink text-white" : "bg-stone-100 text-stone-700 hover:bg-stone-200"}`;
  return (
    <>
      <Card title="Carte">
        <ErrorNote message={error} />
        <div className="flex flex-wrap items-center gap-2">
          {categories.length > 1 && (
            <>
              <button type="button" onClick={() => setFilter("")} className={chip(!filter)}>
                {t("Tout")}
              </button>
              {categories.map((c) => (
                <button key={c} type="button" onClick={() => setFilter(c)} className={chip(filter === c)}>
                  {c}
                </button>
              ))}
            </>
          )}
          <button type="button" onClick={() => setAdding(true)} className={`${button} ml-auto`}>
            + {t("Ajouter un plat")}
          </button>
        </div>
        {withoutPhoto > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <span className="flex-1">
              {t("Les plats avec une vraie photo se vendent mieux.")} {withoutPhoto === 1 ? t("1 plat n'a pas de photo") : t("{n} plats n'ont pas de photo", { n: withoutPhoto })}.
            </span>
            <button type="button" onClick={() => setFilter(filter === NO_PHOTO ? "" : NO_PHOTO)} className="font-semibold text-amber-800 underline">
              {filter === NO_PHOTO ? t("Voir tous les plats") : t("Ajouter les photos")}
            </button>
          </div>
        )}
        <MenuOrder items={items} fetcher={fetcher} base={base} run={run} reload={reload} />
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((item) => <ItemRow key={item.id} item={item} addons={addons} run={run} reload={reload} fetcher={fetcher} upload={uploadImage} />)}
        </ul>
        {adding && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={(e) => e.target === e.currentTarget && setAdding(false)}>
            <div role="dialog" aria-modal="true" aria-label={t("Ajouter un plat")} className="max-h-[90vh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-t-2xl bg-surface p-4 shadow-xl sm:rounded-2xl">
              <div className="flex items-center justify-between gap-2">
                <p className="text-lg font-semibold">{t("Ajouter un plat")}</p>
                <button type="button" onClick={() => setAdding(false)} aria-label={t("Fermer")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-stone-100">
                  ×
                </button>
              </div>
              <ErrorNote message={error} />
            <form
              id="nouveau-plat"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                setPending(null);
                setAdded(null);
                const ok = await run(async () => {
                  const made = (await fetcher(`${base}/items`, {
                    method: "POST",
                    body: {
                      category: text(f.get("category")),
                      name: text(f.get("name")),
                      description: text(f.get("description")) || null,
                      price: Number(f.get("price")),
                      imageUrl: text(f.get("imageUrl")) || null,
                      onSiteOnly: f.get("onSiteOnly") === "on",
                      sortOrder: items.length,
                    },
                  })) as { name?: string; pendingReview?: boolean } | null;
                  if (made?.pendingReview) setPending(made.name ?? "");
                  await reload();
                });
                if (ok) {
                  setAdded(text(f.get("name")));
                  form.reset();
                  setNewForm((n) => n + 1);
                }
              }}
              className="grid gap-2 sm:grid-cols-4"
            >
              <input name="category" required placeholder={t("Catégorie (ex. Plats)")} className={input} />
              <input name="name" required placeholder={t("Nom du plat")} className={input} />
              <input name="description" placeholder={t("Description (facultatif)")} className={input} />
              <input name="price" type="number" min={0} step={50} required placeholder={t("Prix FCFA")} className={input} />
              <PhotoField key={newForm} initial={null} upload={uploadImage} onBusy={setUploading} />
              <OnSiteField />
              {added && (
                <p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800 sm:col-span-4">
                  {t("« {name} » est sur la carte.", { name: added })}
                </p>
              )}
              <button className={`${button} sm:col-span-4`} disabled={uploading}>
                {t("Ajouter le plat")}
              </button>
            </form>
            </div>
          </div>
        )}
        {pending !== null && (
          <p role="status" className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {t("« {name} » est ajouté. Zedeka le vérifie avant de le montrer aux clients.", { name: pending })}
          </p>
        )}
      </Card>

      <Card title="Suppléments">
        <p className="text-sm text-stone-500">
          {t("Rangez les suppléments par rubrique (ex. Boissons, Accompagnement, Fromage) : le client les voit groupés dans la fiche du plat. « Tous les plats » : proposé sur toute la carte (ex. les boissons). Sinon, cochez-le plat par plat dans « Options ». Touchez le carré à gauche pour ajouter une photo : elle s'affiche en petit à côté du supplément.")}
        </p>
        <ul className="divide-y divide-stone-100">
          {[...addons].sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.name.localeCompare(b.name)).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <AddonPhoto
                addon={a}
                upload={uploadImage}
                save={(imageUrl) =>
                  run(async () => {
                    await fetcher(`/addons/${a.id}`, { method: "PATCH", body: { imageUrl } });
                    await reload();
                  })
                }
              />
              <span className={`flex-1 ${a.available ? "" : "opacity-50"}`}>
                {a.name} · {fcfa(a.price)}
              </span>
              <input
                key={`${a.id}-${a.group ?? ""}`}
                defaultValue={a.group ?? ""}
                aria-label={t("Rubrique de « {name} »", { name: a.name })}
                placeholder={t("Rubrique")}
                maxLength={40}
                list="addon-groups"
                onBlur={(e) => {
                  const group = e.target.value.trim();
                  if (group === (a.group ?? "")) return;
                  run(async () => {
                    await fetcher(`/addons/${a.id}`, { method: "PATCH", body: { group: group || null } });
                    await reload();
                  });
                }}
                className={`${input} w-40`}
              />
              <label className="flex items-center gap-1 text-stone-600">
                <input
                  type="checkbox"
                  checked={!!a.allItems}
                  onChange={(e) =>
                    run(async () => {
                      await fetcher(`/addons/${a.id}`, { method: "PATCH", body: { allItems: e.target.checked } });
                      await reload();
                    })
                  }
                />
                {t("Tous les plats")}
              </label>
              <button
                onClick={() =>
                  run(async () => {
                    await fetcher(`/addons/${a.id}`, { method: "PATCH", body: { available: !a.available } });
                    await reload();
                  })
                }
                className={buttonGhost}
              >
                {a.available ? t("Épuisé") : t("Disponible")}
              </button>
            </li>
          ))}
        </ul>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const ok = await run(async () => {
              await fetcher(`${base}/addons`, { method: "POST", body: { name: text(f.get("name")), price: Number(f.get("price")), group: text(f.get("group")) || null } });
              await reload();
            });
            if (ok) form.reset();
          }}
          className="mt-3 flex flex-wrap gap-2 border-t border-stone-100 pt-3"
        >
          <input name="group" maxLength={40} list="addon-groups" placeholder={t("Rubrique (ex. Boissons)")} className={`${input} w-44`} />
          <datalist id="addon-groups">
            {[...new Set(addons.map((a) => a.group).filter((g): g is string => !!g))].map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
          <input name="name" required placeholder={t("Supplément (ex. Coca Cola, Fromage peulh)")} className={`${input} flex-1`} />
          <input name="price" type="number" min={0} step={50} required placeholder={t("Prix FCFA")} className={`${input} w-32`} />
          <button className={button}>{t("Ajouter")}</button>
        </form>
      </Card>
    </>
  );
}
