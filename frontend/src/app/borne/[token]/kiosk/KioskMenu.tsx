"use client";

import { useMemo, useState } from "react";
import { fcfa, offLabel, soldOut, type KioskMode, type MenuItem, type Restaurant } from "@/lib/api";
import { LanguageSwitch, useT } from "@/lib/i18n/client";
import { thumbOf } from "@/lib/media";
import { dishArt } from "@/lib/pattern";
import ItemDialog from "@/app/r/[slug]/ItemDialog";
import { CategoryThumb } from "@/app/r/[slug]/MenuParts";
import { fromPrice, useRestaurantCart } from "@/app/r/[slug]/useRestaurantCart";
import { comboSteps, kindOf, quickPick, suggestionsAfter, type Kind } from "./suggest";

export type KioskCart = ReturnType<typeof useRestaurantCart>;
const POPULAR = "__populaires";
const TODAY = "__jour";

const photo = (m: MenuItem) => (m.imageUrl ? thumbOf(m.imageUrl) : dishArt(m.name, m.category));

// Carte de la borne : rail des catégories à gauche, plats en grandes cartes, barre du panier en bas. Toucher un plat
// ouvre sa fiche ; « + » l'ajoute d'un geste. Après un plat, la borne propose boisson, dessert ou accompagnement, et
// « Faites-en un menu » enchaîne les trois choix.
export default function KioskMenu({
  restaurant,
  cart,
  mode,
  low,
  onLow,
  onCancel,
  onNext,
}: {
  restaurant: Restaurant;
  cart: KioskCart;
  mode: KioskMode;
  low: boolean;
  onLow: () => void;
  onCancel: () => void;
  onNext: () => void;
}) {
  const t = useT();
  // À emporter : les plats « sur place uniquement » (vin…) ne sont pas proposés.
  const menu = useMemo(() => restaurant.menuItems.filter((m) => mode === "SUR_PLACE" || !m.onSiteOnly), [restaurant.menuItems, mode]);
  const popularIds = useMemo(() => restaurant.popularIds ?? [], [restaurant.popularIds]);
  const popular = useMemo(() => popularIds.map((id) => menu.find((m) => m.id === id)).filter((m): m is MenuItem => !!m).slice(0, 9), [popularIds, menu]);
  const today = useMemo(() => menu.filter((m) => m.dishOfDay && !soldOut(m)), [menu]);
  const categories = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (const m of menu) map.set(m.category, [...(map.get(m.category) ?? []), m]);
    return [...map.entries()];
  }, [menu]);
  const rail: { id: string; label: string; items: MenuItem[]; icon?: string }[] = [
    ...(today.length ? [{ id: TODAY, label: t("Plat du jour"), items: today, icon: "⭐" }] : []),
    ...(popular.length >= 3 ? [{ id: POPULAR, label: t("Les plus commandés"), items: popular, icon: "🔥" }] : []),
    ...categories.map(([c, items]) => ({ id: c, label: c, items })),
  ];
  const [active, setActive] = useState(rail[0]?.id ?? "");
  const current = rail.find((r) => r.id === active) ?? rail[0];
  const topIds = new Set(popularIds.slice(0, 5));
  const [opened, setOpened] = useState<MenuItem | null>(null);
  const [upsell, setUpsell] = useState<{ added: MenuItem; items: MenuItem[] } | null>(null);
  const [combo, setCombo] = useState<MenuItem | null>(null);
  const open = restaurant.availability.open;

  const afterAdd = (item: MenuItem) => {
    if ("vibrate" in navigator) navigator.vibrate?.(15);
    const items = suggestionsAfter(item, menu, new Set(cart.lines.map((l) => l.item.id)), popularIds);
    if (items.length || (kindOf(item) === "main" && comboSteps(menu, popularIds).length)) setUpsell({ added: item, items });
  };
  const quickAdd = (item: MenuItem, follow = true) => {
    const pick = quickPick(item);
    if (!pick) return setOpened(item);
    if (cart.add(item, pick.variantId, [], 1, pick.choices) && follow) afterAdd(item);
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3">
        <p className="min-w-0 flex-1 truncate text-center text-lg font-bold">{restaurant.name}</p>
        <LanguageSwitch />
        <button type="button" onClick={onLow} aria-pressed={low} aria-label={t("Écran plus bas")} className="grid h-9 w-9 place-items-center rounded-full bg-stone-100 text-lg">
          ♿
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={t("Catégories de la carte")} className="w-28 shrink-0 space-y-2 overflow-y-auto bg-stone-100 p-2 sm:w-32">
          {rail.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setActive(r.id)}
              aria-current={current?.id === r.id}
              className={`flex w-full flex-col items-center gap-1 rounded-2xl px-1 py-2.5 text-center text-[12px] font-semibold leading-tight ${current?.id === r.id ? "bg-emerald-700 text-white shadow" : "bg-white text-stone-700"}`}
            >
              {r.icon ? <span className="grid h-11 w-11 place-items-center text-3xl">{r.icon}</span> : <CategoryThumb name={r.label} items={r.items} size="h-11 w-11" />}
              <span className="line-clamp-2 hyphens-auto">{r.label}</span>
            </button>
          ))}
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto p-4 pb-6">
          {today[0] && current?.id !== TODAY && (
            <div className="mb-4 flex items-center gap-4 rounded-2xl bg-emerald-700 p-3 text-white">
              {/* eslint-disable-next-line @next/next/no-img-element -- photo du plat du jour */}
              <img src={photo(today[0])} alt="" className="h-16 w-20 rounded-xl object-cover" />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300">⭐ {t("Plat du jour")}</p>
                <p className="truncate text-lg font-bold">{today[0].name}</p>
                <p className="text-sm">{fcfa(fromPrice(today[0]))}</p>
              </div>
              {open && (
                <button type="button" onClick={() => quickAdd(today[0])} className="rounded-full bg-white px-4 py-2 font-semibold text-emerald-800">
                  + {t("Ajouter")}
                </button>
              )}
            </div>
          )}
          <h2 className="mb-3 text-2xl font-bold">
            {current?.icon} {current?.label}
          </h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {current?.items.map((item) => {
              const off = soldOut(item);
              const count = cart.countFor(item.id);
              return (
                <li key={item.id} className={`relative overflow-hidden rounded-2xl bg-white shadow-[0_2px_10px_rgb(0_0_0/0.06)] ring-1 ${count ? "ring-2 ring-emerald-600" : "ring-stone-200"}`}>
                  <button type="button" onClick={() => setOpened(item)} className="block w-full text-left" aria-label={t("Voir {name}", { name: item.name })}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant */}
                    <img src={photo(item)} alt="" loading="lazy" className={`aspect-[4/3] w-full bg-stone-100 object-cover ${off ? "opacity-50 grayscale" : ""}`} />
                    <span className="block px-3 pb-3 pt-2">
                      <span className="line-clamp-2 min-h-[2.5em] font-semibold leading-tight">{item.name}</span>
                      <span className="mt-1 block font-bold text-emerald-700">
                        {item.variants.length > 1 ? t("dès {price}", { price: fcfa(fromPrice(item)) }) : fcfa(fromPrice(item))}
                      </span>
                    </span>
                  </button>
                  <span className="pointer-events-none absolute left-2 top-2 flex flex-col items-start gap-1">
                    {off ? (
                      <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-bold text-white">{t(offLabel(item))}</span>
                    ) : (
                      topIds.has(item.id) && <span className="rounded-full bg-amber-300 px-2 py-0.5 text-[11px] font-bold text-stone-900">{t("Populaire")}</span>
                    )}
                    {item.onSiteOnly && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-800">{t("Sur place uniquement")}</span>}
                  </span>
                  {open && !off && (
                    <button
                      type="button"
                      onClick={() => quickAdd(item)}
                      aria-label={t("Ajouter {name}", { name: item.name })}
                      className={`absolute bottom-3 right-3 grid h-10 min-w-10 place-items-center rounded-full px-2 text-lg font-bold shadow-md active:scale-90 ${count ? "bg-emerald-600 text-white" : "bg-emerald-700 text-white"}`}
                    >
                      {count ? count : "+"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </main>
      </div>
      <footer className="flex items-center gap-3 border-t border-stone-200 bg-white p-3">
        <button type="button" onClick={onCancel} className="rounded-2xl border border-stone-300 px-4 py-4 font-semibold">
          ✕ {t("Annuler")}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-xl font-bold tabular-nums">{fcfa(cart.subtotal)}</p>
          <p className="text-sm text-stone-500">
            {t("{n} article(s)", { n: cart.count })} · {mode === "SUR_PLACE" ? t("Sur place") : t("À emporter")}
          </p>
        </div>
        <button type="button" disabled={!cart.count} onClick={onNext} className="rounded-2xl bg-emerald-700 px-6 py-4 text-lg font-bold text-white disabled:bg-stone-300">
          {t("Voir ma commande")} →
        </button>
      </footer>

      {opened && (
        <ItemDialog
          key={opened.id}
          item={opened}
          open={open}
          onClose={() => setOpened(null)}
          onAdd={(variantId, addonIds, quantity, choices, note, units) => {
            const item = opened;
            setOpened(null);
            if (cart.add(item, variantId, addonIds, quantity, choices, note, units) && !combo) afterAdd(item);
          }}
        />
      )}

      {upsell && !opened && (
        <div className="absolute inset-0 z-40 flex items-end bg-black/45" onClick={() => setUpsell(null)}>
          <div className="w-full rounded-t-3xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
            <p className="flex items-center gap-3 text-lg font-bold">
              <span className="text-3xl">✅</span>
              {t("{name} ajouté", { name: upsell.added.name })}
            </p>
            {upsell.items.length > 0 && (
              <>
                <h2 className="mt-3 text-2xl font-extrabold">{t("Complétez votre repas ?")}</h2>
                <ul className="mt-4 grid grid-cols-3 gap-3">
                  {upsell.items.map((m) => (
                    <li key={m.id} className="overflow-hidden rounded-2xl bg-stone-50 text-center ring-1 ring-stone-200">
                      {/* eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant */}
                      <img src={photo(m)} alt="" className="aspect-[4/3] w-full object-cover" />
                      <p className="mt-2 line-clamp-1 px-2 font-semibold">{m.name}</p>
                      <p className="font-bold text-emerald-700">+ {fcfa(fromPrice(m))}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setUpsell((u) => (u ? { ...u, items: u.items.filter((x) => x.id !== m.id) } : u));
                          quickAdd(m, false);
                        }}
                        className="m-2 w-[calc(100%-1rem)] rounded-xl bg-emerald-700 py-2.5 font-semibold text-white"
                      >
                        {t("Ajouter")}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {kindOf(upsell.added) === "main" && comboSteps(menu, popularIds).length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCombo(upsell.added);
                  setUpsell(null);
                }}
                className="mt-4 flex w-full items-center gap-3 rounded-2xl bg-amber-50 p-4 text-left ring-1 ring-amber-200"
              >
                <span className="text-3xl">🍱</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{t("Faites-en un menu")}</span>
                  <span className="text-sm text-stone-600">{comboSteps(menu, popularIds).map((s) => kindLabel(s.kind, t)).join(" + ")}</span>
                </span>
                <span className="rounded-full bg-emerald-700 px-4 py-2 font-semibold text-white">{t("Composer")}</span>
              </button>
            )}
            <button type="button" onClick={() => setUpsell(null)} className="mt-4 w-full rounded-2xl border border-stone-300 py-4 text-lg font-semibold">
              {t("Non merci, continuer")}
            </button>
          </div>
        </div>
      )}

      {combo && (
        <ComboBuilder
          main={combo}
          steps={comboSteps(menu, popularIds)}
          onClose={() => setCombo(null)}
          onDone={(picked) => {
            for (const m of picked) {
              const pick = quickPick(m);
              if (pick) cart.add(m, pick.variantId, [], 1, pick.choices);
            }
            setCombo(null);
          }}
        />
      )}
    </div>
  );
}

function kindLabel(kind: Kind, t: ReturnType<typeof useT>) {
  return kind === "drink" ? t("boisson") : kind === "dessert" ? t("dessert") : t("accompagnement");
}

// « Faites-en un menu » : accompagnement, boisson puis dessert, un choix par étape (ou « Passer »). Les plats choisis
// s'ajoutent au panier à leur prix de la carte.
function ComboBuilder({ main, steps, onClose, onDone }: { main: MenuItem; steps: { kind: Exclude<Kind, "main">; items: MenuItem[] }[]; onClose: () => void; onDone: (picked: MenuItem[]) => void }) {
  const t = useT();
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<(MenuItem | null)[]>(steps.map(() => null));
  const s = steps[step];
  const last = step === steps.length - 1;
  const next = (list = picked) => (last ? onDone(list.filter((m): m is MenuItem => !!m)) : setStep(step + 1));
  const skip = () => {
    const list = picked.map((x, i) => (i === step ? null : x));
    setPicked(list);
    next(list);
  };
  const title = s.kind === "drink" ? t("Choisissez votre boisson") : s.kind === "dessert" ? t("Choisissez votre dessert") : t("Choisissez votre accompagnement");
  const extra = picked.reduce((sum, m) => sum + (m ? fromPrice(m) : 0), 0);
  return (
    <div role="dialog" aria-modal="true" className="absolute inset-0 z-40 flex flex-col bg-[#F4F7F4]">
      <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3">
        <button type="button" onClick={() => (step ? setStep(step - 1) : onClose())} className="font-semibold text-emerald-700">
          ← {t("Retour")}
        </button>
        <p className="min-w-0 flex-1 truncate text-center font-bold">{t("Menu {name}", { name: main.name })}</p>
        <span className="text-sm text-stone-500">
          {step + 1} / {steps.length}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto mb-4 flex w-32 gap-1.5">
          {steps.map((_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-emerald-600" : "bg-stone-300"}`} />
          ))}
        </div>
        <h2 className="text-center text-3xl font-extrabold">{title}</h2>
        <p className="mt-1 text-center text-sm text-stone-500">
          {picked
            .map((m, i) => (m && i !== step ? `✓ ${m.name}` : null))
            .filter(Boolean)
            .join(" · ")}
        </p>
        <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3">
          {s.items.map((m) => {
            const on = picked[step]?.id === m.id;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked((p) => p.map((x, i) => (i === step ? (on ? null : m) : x)))}
                  className={`relative w-full overflow-hidden rounded-2xl bg-white text-center ${on ? "ring-4 ring-emerald-600" : "ring-1 ring-stone-200"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant */}
                  <img src={photo(m)} alt="" className="aspect-[4/3] w-full object-cover" />
                  {on && <span className="absolute left-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">✓ {t("Choisi")}</span>}
                  <span className="block px-2 pt-2 font-semibold">{m.name}</span>
                  <span className="block pb-3 font-bold text-emerald-700">+ {fcfa(fromPrice(m))}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <footer className="flex gap-3 border-t border-stone-200 bg-white p-3">
        <button type="button" onClick={skip} className="rounded-2xl border border-stone-300 px-6 py-4 font-semibold">
          {t("Passer")}
        </button>
        <button type="button" onClick={() => next()} className="flex-1 rounded-2xl bg-emerald-700 py-4 text-lg font-bold text-white">
          {last ? (extra ? t("Ajouter au panier · + {price}", { price: fcfa(extra) }) : t("Terminer le menu")) : t("Suivant : {what} ?", { what: kindLabel(steps[step + 1].kind, t) })} →
        </button>
      </footer>
    </div>
  );
}
