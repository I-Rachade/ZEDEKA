"use client";

import { useMemo } from "react";
import { lineLabel, type MenuItem, type Restaurant } from "@/lib/api";
import { lineKey, saveCart, useCart, type StoredCart } from "@/lib/cart";
import { tr } from "@/lib/i18n";

// Panier du restaurant affiché, gardé sur l'appareil (un seul restaurant à la fois).

// units : nombre de pièces d'un plat à composer (ex. 3 boules de khom), pour un plat qui en a (MenuItem.unitName).
export type CartLine = { key: string; item: MenuItem; variantId?: string; addonIds: string[]; choices?: string[]; note?: string; quantity: number; units?: number };

// Pièces d'un plat à composer : au moins le minimum du restaurant ; 1 pour un plat ordinaire.
export const unitsOf = (item: MenuItem, units?: number) => (item.unitName ? Math.max(units ?? 0, item.minUnits ?? 1, 1) : 1);

// Plat à composer : le prix d'une pièce fois le nombre de pièces ; les suppléments comptent une fois par plat.
export function unitPrice(item: MenuItem, variantId: string | undefined, addonIds: string[], units?: number) {
  const base = (item.variants.find((v) => v.id === variantId)?.price ?? item.price) * unitsOf(item, units);
  return base + item.addons.filter((a) => addonIds.includes(a.id)).reduce((s, a) => s + a.price, 0);
}

export function describe(line: CartLine) {
  return lineLabel({
    name: line.item.name,
    variantName:
      [
        line.item.unitName ? `${unitsOf(line.item, line.units)} × ${line.item.unitName}` : undefined,
        line.item.variants.find((v) => v.id === line.variantId)?.name,
        ...(line.item.options ?? []).map((g, i) => (line.choices?.[i] ? `${g.name} : ${line.choices[i]}` : "")), line.note ? `Note : ${line.note}` : ""]
        .filter(Boolean)
        .join(" · ") || null,
    addons: line.item.addons.filter((a) => line.addonIds.includes(a.id)),
  });
}

export const fromPrice = (item: MenuItem) => (item.variants.length ? Math.min(...item.variants.map((v) => v.price)) : item.price);

// Panier gardé sur le téléphone, relu avec la carte du jour. Plat, variante ou supplément retiré de la carte depuis
// l'ajout : la ligne ou le supplément est enlevé, et `removed` dit au client ce qui a été enlevé (audit du
// 15 décembre 2026 : avant, le plat disparaissait sans rien dire, ou la commande était refusée).
export function cartWithMenu(stored: StoredCart | null | undefined, restaurant: Pick<Restaurant, "slug" | "menuItems">): { lines: CartLine[]; removed: string[] } {
  if (stored?.slug !== restaurant.slug) return { lines: [], removed: [] };
  const removed: string[] = [];
  const lines = stored.lines.flatMap((l): CartLine[] => {
    const item = restaurant.menuItems.find((m) => m.id === l.menuItemId);
    if (!item) {
      removed.push(l.name ? tr("« {name} » n'est plus à la carte", { name: l.name }) : tr("Un plat n'est plus à la carte"));
      return [];
    }
    if (item.variants.length && !item.variants.some((v) => v.id === l.variantId)) {
      removed.push(tr("« {name} » : ce choix n'est plus proposé", { name: item.name }));
      return [];
    }
    const addonIds = l.addonIds.filter((id) => item.addons.some((a) => a.id === id));
    if (addonIds.length < l.addonIds.length) removed.push(tr("« {name} » : un supplément n'est plus proposé", { name: item.name }));
    return [{ key: l.key, item, variantId: l.variantId, addonIds, choices: l.choices, note: l.note, quantity: l.quantity, ...(l.units ? { units: l.units } : {}) }];
  });
  return { lines, removed };
}

export function useRestaurantCart(restaurant: Restaurant) {
  const stored = useCart();
  const { lines, removed } = useMemo(() => cartWithMenu(stored, restaurant), [stored, restaurant]);
  const otherCart = stored && stored.slug !== restaurant.slug && stored.lines.length > 0 ? stored : null;

  const save = (next: CartLine[]) => saveCart(restaurant.slug, restaurant.name, next.map(({ item, ...l }) => ({ ...l, menuItemId: item.id, name: item.name })));
  // Le client a lu ce qui a été enlevé : le panier gardé ne contient plus que ce qui est commandable.
  const acceptRemoved = () => save(lines);

  // Renvoie false si le client refuse de vider le panier d'un autre restaurant.
  function add(item: MenuItem, variantId: string | undefined, addonIds: string[], quantity = 1, choices: string[] = [], note?: string, units?: number): boolean {
    if (otherCart && !window.confirm(tr("Votre panier contient des plats de {name}. Le vider pour commander ici ?", { name: otherCart.name }))) return false;
    const u = item.unitName ? unitsOf(item, units) : undefined;
    const key = lineKey(item.id, variantId, addonIds, choices, note, u);
    const existing = lines.find((l) => l.key === key);
    save(existing ? lines.map((l) => (l.key === key ? { ...l, quantity: l.quantity + quantity } : l)) : [...lines, { key, item, variantId, addonIds, ...(choices.length ? { choices } : {}), ...(note ? { note } : {}), ...(u ? { units: u } : {}), quantity }]);
    return true;
  }

  const change = (key: string, delta: number) => save(lines.map((l) => (l.key === key ? { ...l, quantity: l.quantity + delta } : l)).filter((l) => l.quantity > 0));
  const remove = (key: string) => save(lines.filter((l) => l.key !== key));

  const subtotal = lines.reduce((s, l) => s + unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity, 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const countFor = (id: string) => lines.filter((l) => l.item.id === id).reduce((s, l) => s + l.quantity, 0);

  return { lines, removed, acceptRemoved, otherCart, add, change, remove, subtotal, count, countFor };
}
