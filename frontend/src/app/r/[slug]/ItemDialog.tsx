"use client";

import { DialogBox } from "@/components/DialogBox";
import { useEffect, useState } from "react";
import { Icon } from "@/components/panel/icons";
import {
  choiceMissing,
  fcfa,
  joinChoice,
  limitFor,
  soldOut,
  splitChoice,
  type MenuItem,
} from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { fromPrice, unitPrice } from "./useRestaurantCart";

// Fiche d'un plat : photos, taille à choisir (obligatoire si le plat en a), choix sans prix (sauce, cuisson…),
// suppléments facultatifs rangés par rubrique (Boissons, Accompagnement…), instruction pour la cuisine, quantité (limitée au stock s'il y en a un) et total recalculé à chaque choix.
export default function ItemDialog({
  item,
  open,
  shop = false,
  onAdd,
  onClose,
}: {
  item: MenuItem;
  open: boolean;
  shop?: boolean; // commerce de type Boutique : « article », « Boutique fermée »
  onAdd: (
    variantId: string | undefined,
    addonIds: string[],
    quantity: number,
    choices: string[],
    note?: string,
    units?: number,
  ) => void;
  onClose: () => void;
}) {
  const [variantId, setVariantId] = useState<string | undefined>(
    // Taille la moins chère cochée d'office : le bouton « Ajouter » est actif tout de suite.
    item.variants.length
      ? item.variants.reduce((a, v) => (v.price < a.price ? v : a)).id
      : undefined,
  );
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const groups = item.options ?? [];
  // Réponses par question ; plusieurs réponses : séparées par des virgules. Une seule réponse possible et obligatoire :
  // cochée d'office.
  const [choices, setChoices] = useState<string[]>(
    groups.map((g) =>
      g.values.length === 1 && !g.optional ? g.values[0] : "",
    ),
  );
  const toggleChoice = (gi: number, v: string) =>
    setChoices((cs) =>
      cs.map((c, j) => {
        if (j !== gi) return c;
        const g = groups[gi];
        const now = splitChoice(c);
        if (now.includes(v))
          return g.optional || g.multiple
            ? joinChoice(now.filter((x) => x !== v))
            : c; // obligatoire à un choix : on ne décoche pas
        if (!g.multiple) return v;
        return g.max && now.length >= g.max ? c : joinChoice([...now, v]);
      }),
    );
  // Rubriques en un seul bouton (ex. « Jus naturel ») : ouvertes par le client pour voir le choix.
  const [unfolded, setUnfolded] = useState<string[]>([]);
  // La quantité se change ensuite dans le panier : la fiche ajoute un plat à la fois.
  const quantity = 1;
  // Plat à composer (ex. khom) : le client choisit le nombre de pièces, au moins le minimum du restaurant.
  const minUnits = Math.max(item.minUnits ?? 1, 1);
  const [units, setUnits] = useState(minUnits);
  const [note, setNote] = useState("");
  const t = useT();
  // Suppléments rangés par rubrique : « Suppléments » (sans rubrique) en haut, les boissons en bas, le reste entre.
  const plain = t("Suppléments");
  const addonGroups: {
    name: string;
    required: boolean;
    min: number;
    max: number | null;
    folded: boolean;
    addons: MenuItem["addons"];
  }[] = [];
  for (const a of item.addons) {
    const name = a.group?.trim() || plain;
    const g = addonGroups.find((x) => x.name === name);
    if (g) g.addons.push(a);
    else {
      const limit = a.group?.trim()
        ? limitFor(item, a.group.trim())
        : undefined;
      addonGroups.push({
        name,
        required:
          !!a.group?.trim() &&
          (item.requiredGroups ?? []).includes(a.group.trim()),
        min: limit?.min ?? 0,
        max: limit?.max ?? null,
        folded: !!a.group?.trim() && !!a.folded,
        addons: [a],
      });
    }
  }
  const rank = (g: { name: string; addons: MenuItem["addons"] }) =>
    !g.addons[0].group?.trim() || /^suppl[ée]ments?$/i.test(g.name)
      ? 0
      : /boisson/i.test(g.name)
        ? 2
        : 1;
  addonGroups.sort((a, b) => rank(a) - rank(b));
  // Rubrique obligatoire (ex. Accompagnement) : un choix et un seul.
  const missingGroup = addonGroups.find(
    (g) => g.required && !g.addons.some((a) => addonIds.includes(a.id)),
  );
  // Nombre de choix fixé par le restaurant : un minimum avant d'ajouter, un maximum à ne pas dépasser.
  const taken = (g: (typeof addonGroups)[number]) =>
    g.addons.filter((a) => addonIds.includes(a.id)).length;
  const shortGroup = addonGroups.find(
    (g) => !g.required && g.min > 0 && taken(g) < g.min,
  );
  const limitLabel = (g: (typeof addonGroups)[number]) =>
    !g.min && g.max === 1
      ? t("Facultatif · un seul choix")
      : g.min && g.max
        ? t("{min} à {max} choix", { min: g.min, max: g.max })
        : g.min
          ? t("Au moins {n} choix", { n: g.min })
          : g.max
            ? t("Jusqu'à {n} choix", { n: g.max })
            : null;
  const pick = (g: (typeof addonGroups)[number], id: string, on: boolean) =>
    setAddonIds((ids) => {
      // Un seul choix (obligatoire, ou facultatif limité à 1) : le nouveau remplace l'ancien.
      const single = g.required || g.max === 1;
      const rest = single
        ? ids.filter((x) => !g.addons.some((a) => a.id === x))
        : ids.filter((x) => x !== id);
      return on || g.required ? [...rest, id] : rest;
    });
  const needsVariant = item.variants.length > 0 && !variantId;
  const missingChoice = groups.find((g, i) => choiceMissing(g, choices[i]));
  const gone = soldOut(item);
  const photos = [item.imageUrl, ...(item.imageUrls ?? [])].filter(
    (u): u is string => !!u,
  );
  const base = fromPrice(item);
  const total =
    unitPrice(
      item,
      variantId ?? (item.variants.length ? item.variants[0].id : undefined),
      addonIds,
      units,
    ) * quantity;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <DialogBox
        aria-label={item.name}
        onClick={(e) => e.stopPropagation()}
        className="anim-slide-up flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[14px] bg-stone-50 sm:rounded-[12px]"
      >
        <span
          aria-hidden="true"
          className="mx-auto mb-2 mt-2 block h-[5px] w-9 shrink-0 rounded-full bg-stone-300 sm:hidden"
        />
        <div className="relative grid flex-1 overflow-y-auto sm:grid-cols-[2fr_3fr]">
          <button
            onClick={onClose}
            aria-label={t("Fermer")}
            className="glass absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-full text-stone-600"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
          <div className="space-y-2 bg-surface p-4 pb-5 sm:border-r sm:border-stone-100">
            {photos.length > 1 ? (
              // Plusieurs photos : on les fait défiler du doigt, une à la fois.
              <div className="-mx-4 -mt-4 mb-3 flex aspect-[16/10] w-[calc(100%+2rem)] max-w-none snap-x snap-mandatory overflow-x-auto sm:m-0 sm:w-full sm:rounded-[12px]">
                {photos.map((src, i) => (
                  // eslint-disable-next-line @next/next/no-img-element -- photos fournies par les restaurants
                  <img
                    key={src}
                    src={src}
                    alt={t("Photo {n} sur {total} : {name}", {
                      n: i + 1,
                      total: photos.length,
                      name: item.name,
                    })}
                    className="h-full w-full shrink-0 snap-center object-cover"
                  />
                ))}
              </div>
            ) : photos.length === 1 ? (
              // eslint-disable-next-line @next/next/no-img-element -- photos fournies par les restaurants
              <img
                src={photos[0]}
                alt={t("Photo : {name}", { name: item.name })}
                className="-mx-4 -mt-4 mb-3 aspect-[16/10] w-[calc(100%+2rem)] max-w-none object-cover sm:m-0 sm:w-full sm:rounded-[12px]"
              />
            ) : (
              <div className="-mx-4 -mt-4 mb-3 grid aspect-[16/10] w-[calc(100%+2rem)] place-items-center bg-stone-100 text-stone-300 sm:m-0 sm:w-full sm:rounded-[12px]">
                <Icon name="menu" className="h-12 w-12" />
              </div>
            )}
            <h2 className="pr-10 text-[28px] font-bold leading-tight">
              {item.name}
            </h2>
            {item.description && (
              <p className="text-[15px] text-stone-500">{item.description}</p>
            )}
            <p className="text-[17px] text-stone-600">
              {item.variants.length
                ? t("dès {price}", { price: fcfa(base) })
                : fcfa(base)}
            </p>
            {photos.length > 1 && (
              <p className="text-[13px] text-stone-500">
                {t("{n} photos : faites glisser pour les voir", {
                  n: photos.length,
                })}
              </p>
            )}
            {gone ? (
              <p className="text-[15px] font-semibold text-stone-600">
                {t("Épuisé pour le moment")}
              </p>
            ) : item.stock != null && item.stock <= 5 ? (
              <p className="text-[15px] font-medium text-amber-700">
                {t("Plus que {n} disponible(s)", { n: item.stock })}
              </p>
            ) : null}
          </div>

          <div className="space-y-6 p-4 sm:pr-14">
            {item.variants.length > 0 && (
              <fieldset>
                <legend className="mb-2 flex w-full items-center justify-between px-4 text-[13px] uppercase tracking-wide text-stone-500">
                  {t("Taille ou formule")}
                  <span
                    className={`normal-case tracking-normal ${needsVariant ? "font-medium text-amber-700" : ""}`}
                  >
                    {t("Obligatoire")}
                  </span>
                </legend>
                <div className="ios-list overflow-hidden rounded-[10px] bg-surface">
                  {item.variants.map((v) => (
                    <label
                      key={v.id}
                      className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-[17px] active:bg-stone-100"
                    >
                      <input
                        type="radio"
                        name="variant"
                        className="sr-only"
                        checked={variantId === v.id}
                        onChange={() => setVariantId(v.id)}
                      />
                      <span className="flex-1">{v.name}</span>
                      <span className="text-[15px] text-stone-500">
                        {v.price > base
                          ? `+ ${fcfa(v.price - base)}`
                          : fcfa(v.price)}
                      </span>
                      {/* Coche iOS à droite pour le choix unique. */}
                      <span
                        className={`w-5 text-emerald-600 ${variantId === v.id ? "" : "invisible"}`}
                      >
                        <Icon name="check" className="h-5 w-5" />
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {groups.map((g, gi) => (
              <fieldset key={g.name}>
                <legend className="mb-2 flex w-full items-center justify-between px-4 text-[13px] uppercase tracking-wide text-stone-500">
                  {g.name}
                  <span
                    className={`normal-case tracking-normal ${choiceMissing(g, choices[gi]) ? "font-medium text-amber-700" : ""}`}
                  >
                    {[
                      g.optional ? t("Facultatif") : t("Obligatoire"),
                      g.multiple
                        ? g.max
                          ? t("Jusqu'à {n} choix", { n: g.max })
                          : t("Plusieurs choix")
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </legend>
                <div className="ios-list overflow-hidden rounded-[10px] bg-surface">
                  {g.values.map((v) => {
                    const on = splitChoice(choices[gi]).includes(v);
                    // Maximum atteint : les autres réponses attendent qu'on en retire une.
                    const full =
                      !on &&
                      !!g.multiple &&
                      !!g.max &&
                      splitChoice(choices[gi]).length >= g.max;
                    const radio = !g.multiple && !g.optional;
                    return (
                      <label
                        key={v}
                        className={`flex min-h-11 items-center justify-between gap-2 px-4 py-3 text-[17px] ${full ? "opacity-40" : "cursor-pointer active:bg-stone-100"}`}
                      >
                        <input
                          type={radio ? "radio" : "checkbox"}
                          name={radio ? `choice-${gi}` : undefined}
                          className="sr-only"
                          checked={on}
                          disabled={full}
                          onChange={() => toggleChoice(gi, v)}
                        />
                        <span className="flex-1">{v}</span>
                        <span
                          className={`w-5 text-emerald-600 ${on ? "" : "invisible"}`}
                        >
                          <Icon name="check" className="h-5 w-5" />
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            {item.unitName && !gone && (
              <div className="flex items-center justify-between gap-3 rounded-[10px] bg-surface px-4 py-3">
                <div>
                  <p className="text-[17px] font-medium">
                    {t("Nombre de {unit}", {
                      unit: /[sx]$/i.test(item.unitName)
                        ? item.unitName
                        : `${item.unitName}s`,
                    })}
                  </p>
                  <p className="text-[13px] text-stone-500">
                    {t("{price} l'unité", { price: fcfa(item.price) })}
                    {minUnits > 1 && (
                      <> · {t("{n} au minimum", { n: minUnits })}</>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setUnits((u) => Math.max(minUnits, u - 1))}
                    disabled={units <= minUnits}
                    className="grid h-10 w-10 place-items-center rounded-full border border-stone-300 text-xl disabled:opacity-40"
                    aria-label={t("Retirer un")}
                  >
                    −
                  </button>
                  <span className="w-6 text-center text-lg font-semibold tabular-nums">
                    {units}
                  </span>
                  <button
                    type="button"
                    onClick={() => setUnits((u) => Math.min(50, u + 1))}
                    className="grid h-10 w-10 place-items-center rounded-full border border-emerald-600 text-xl text-emerald-700"
                    aria-label={t("Ajouter un")}
                  >
                    +
                  </button>
                </div>
              </div>
            )}
            {addonGroups.map((g) => (
              <fieldset key={g.name}>
                <legend className="mb-2 flex w-full items-center justify-between px-4 text-[13px] uppercase tracking-wide text-stone-500">
                  {g.name}
                  {g.required ? (
                    <span
                      className={`normal-case tracking-normal ${missingGroup === g ? "font-medium text-amber-700" : ""}`}
                    >
                      {t("Obligatoire")}
                    </span>
                  ) : limitLabel(g) ? (
                    <span
                      className={`normal-case tracking-normal ${shortGroup === g ? "font-medium text-amber-700" : ""}`}
                    >
                      {limitLabel(g)}
                    </span>
                  ) : (
                    <span className="normal-case tracking-normal">
                      {t("Facultatif")}
                    </span>
                  )}
                </legend>
                {g.folded && !unfolded.includes(g.name) ? (
                  // Un seul bouton (ex. « Jus naturel · 800 FCFA ») : le choix (ananas, goyave…) s'ouvre en le touchant.
                  <button
                    type="button"
                    onClick={() => setUnfolded((u) => [...u, g.name])}
                    className="flex min-h-11 w-full items-center gap-3 rounded-[10px] bg-surface px-4 py-3 text-left text-[17px] active:bg-stone-100"
                  >
                    <span
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-stone-300 text-[15px] leading-none text-stone-400"
                      aria-hidden="true"
                    >
                      +
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block">{g.name}</span>
                      {taken(g) > 0 && (
                        <span className="block truncate text-[13px] text-emerald-700">
                          {g.addons
                            .filter((a) => addonIds.includes(a.id))
                            .map((a) => a.name)
                            .join(", ")}
                        </span>
                      )}
                    </span>
                    <span className="text-[15px] text-stone-500">
                      {(() => {
                        const prices = g.addons.map((a) => a.price);
                        const low = Math.min(...prices);
                        if (!low && prices.every((p) => !p))
                          return t("gratuit");
                        return prices.every((p) => p === low)
                          ? `+ ${fcfa(low)}`
                          : t("dès {price}", { price: fcfa(low) });
                      })()}
                    </span>
                    <Icon name="chevron" className="h-4 w-4 text-stone-300" />
                  </button>
                ) : (
                  <div className="ios-list overflow-hidden rounded-[10px] bg-surface">
                    {g.addons.map((a) => {
                      const on = addonIds.includes(a.id);
                      // Maximum atteint : les autres choix de la rubrique attendent qu'on en retire un.
                      const full =
                        !g.required &&
                        !on &&
                        g.max !== null &&
                        taken(g) >= g.max;
                      return (
                        <label
                          key={a.id}
                          className={`flex min-h-11 items-center gap-3 px-4 py-3 text-[17px] ${full ? "opacity-40" : "cursor-pointer active:bg-stone-100"}`}
                        >
                          <input
                            type={g.required ? "radio" : "checkbox"}
                            name={g.required ? `addon-${g.name}` : undefined}
                            className="peer sr-only"
                            checked={on}
                            disabled={full}
                            onChange={(e) => pick(g, a.id, e.target.checked)}
                          />
                          {/* Rond « + » qui devient une coche verte quand le supplément est pris. */}
                          <span
                            aria-hidden="true"
                            className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[15px] leading-none peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 ${on ? "border-emerald-600 bg-emerald-600 text-white" : "border-stone-300 text-stone-400"}`}
                          >
                            {on ? (
                              <Icon name="check" className="h-4 w-4" />
                            ) : (
                              "+"
                            )}
                          </span>
                          {a.imageUrl && (
                            // Petite photo du supplément (boisson, accompagnement, épice), si le restaurant en a mis une.
                            // eslint-disable-next-line @next/next/no-img-element -- photos fournies par les restaurants
                            <img
                              src={a.imageUrl}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="h-11 w-11 shrink-0 rounded-lg object-cover"
                            />
                          )}
                          <span className="flex-1">{a.name}</span>
                          <span className="text-[15px] text-stone-500">
                            {a.price ? `+ ${fcfa(a.price)}` : t("gratuit")}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            ))}
            {!gone && (
              <label className="block">
                <span className="mb-2 block px-4 text-[13px] uppercase tracking-wide text-stone-500">
                  {shop
                    ? t("Précision pour le vendeur")
                    : t("Instruction pour la cuisine")}
                </span>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value.slice(0, 140))}
                  rows={2}
                  maxLength={140}
                  placeholder={
                    shop
                      ? t("Ex. taille, couleur (facultatif)")
                      : t(
                          "Ex. sans oignon, bien cuit, peu pimenté (facultatif)",
                        )
                  }
                  className="w-full resize-none rounded-[10px] border border-stone-200 bg-surface px-4 py-3 text-[16px] placeholder:text-stone-400 focus:border-emerald-500 focus:outline-none"
                />
              </label>
            )}
            {item.variants.length === 0 &&
              item.addons.length === 0 &&
              groups.length === 0 && (
                <p className="text-sm text-stone-500">
                  {shop
                    ? t("Pas d'option pour cet article.")
                    : t("Pas d'option pour ce plat.")}
                </p>
              )}
          </div>
        </div>

        <div className="glass hairline-t px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button
            disabled={
              !open ||
              gone ||
              needsVariant ||
              !!missingChoice ||
              !!missingGroup ||
              !!shortGroup
            }
            onClick={() =>
              onAdd(
                variantId,
                addonIds,
                quantity,
                choices,
                note.trim() || undefined,
                item.unitName ? units : undefined,
              )
            }
            className="flex h-12 w-full items-center justify-between gap-3 whitespace-nowrap rounded-full bg-emerald-600 px-5 text-[16px] font-semibold text-white transition active:scale-[0.98] disabled:bg-stone-300"
          >
            <span className="truncate">
              {!open
                ? shop
                  ? t("Boutique fermée")
                  : t("Restaurant fermé")
                : gone
                  ? t("Épuisé")
                  : needsVariant
                    ? t("Choisissez une taille")
                    : missingChoice
                      ? t("Choisissez : {name}", { name: missingChoice.name })
                      : missingGroup
                        ? t("Choisissez : {name}", { name: missingGroup.name })
                        : shortGroup
                          ? t("{name} : encore {n}", {
                              name: shortGroup.name,
                              n: shortGroup.min - taken(shortGroup),
                            })
                          : t("Ajouter au panier")}
            </span>
            <span className="shrink-0">{fcfa(total)}</span>
          </button>
        </div>
      </DialogBox>
    </div>
  );
}
