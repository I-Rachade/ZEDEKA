import { soldOut, type MenuItem } from "@/lib/api";

// Familles de plats reconnues d'après la catégorie (puis le nom) : la borne propose une boisson, un accompagnement ou
// un dessert après un plat, et compose un « menu » avec ces trois étapes. Rien n'est inventé : seulement les plats de
// la carte du restaurant, à leur prix.
export type Kind = "drink" | "side" | "dessert" | "main";
const KINDS: [Exclude<Kind, "main">, RegExp][] = [
  ["drink", /boisson|\bjus\b|drink|soda|bi[eè]re|\beaux?\b|cocktail|\bvins?\b|caf[eé]|th[eé]\b|smoothie|milk/i],
  ["dessert", /dessert|sucr[eé]|glace|g[aâ]teau|p[aâ]tisserie|cr[eê]pe|beignet|yaourt|fruit/i],
  ["side", /accompagnement|garniture|frites?\b|\bside|salade|alloco|atti[eé]k[eé]/i],
];

export function kindOf(item: Pick<MenuItem, "category" | "name">): Kind {
  for (const [kind, re] of KINDS) if (re.test(item.category)) return kind;
  for (const [kind, re] of KINDS) if (re.test(item.name)) return kind;
  return "main";
}

// Plat ajoutable d'un geste (sans question à poser) : taille la moins chère, choix uniques déjà faits.
export function quickPick(item: MenuItem): { variantId?: string; choices: string[] } | null {
  const groups = item.options ?? [];
  const mustPick =
    (item.requiredGroups ?? []).some((r) => item.addons.some((a) => a.group?.trim() === r)) ||
    (item.choiceLimits ?? []).some((l) => l.min > 0 && item.addons.some((a) => a.group?.trim() === l.group)) ||
    !!item.unitName;
  if (soldOut(item) || mustPick || groups.some((g) => g.values.length !== 1)) return null;
  const variant = item.variants.length ? item.variants.reduce((a, v) => (v.price < a.price ? v : a)) : undefined;
  return { variantId: variant?.id, choices: groups.map((g) => g.values[0]) };
}

// Plats d'une famille, les plus commandés d'abord, sans ceux déjà au panier ni les épuisés.
export function ofKind(menu: MenuItem[], kind: Kind, exclude: Set<string>, popularIds: string[] = []): MenuItem[] {
  const rank = (id: string) => {
    const i = popularIds.indexOf(id);
    return i < 0 ? popularIds.length : i;
  };
  return menu.filter((m) => kindOf(m) === kind && !exclude.has(m.id) && !soldOut(m)).sort((a, b) => rank(a.id) - rank(b.id));
}

// Après un plat : une boisson, un dessert, un accompagnement (le plus commandé de chaque famille), puis d'autres pour
// arriver à `n`. Après une boisson ou un dessert : rien (on ne relance pas le client à chaque ajout).
export function suggestionsAfter(added: MenuItem, menu: MenuItem[], inCart: Set<string>, popularIds: string[] = [], n = 3): MenuItem[] {
  if (kindOf(added) !== "main") return [];
  const exclude = new Set([...inCart, added.id]);
  const lists = (["drink", "dessert", "side"] as const).map((k) => ofKind(menu, k, exclude, popularIds));
  const out: MenuItem[] = [];
  for (let round = 0; out.length < n && lists.some((l) => l.length > round); round++)
    for (const l of lists) if (l[round] && out.length < n) out.push(l[round]);
  return out;
}

// Étapes du « menu » à composer après un plat : seulement les familles présentes sur la carte.
export function comboSteps(menu: MenuItem[], popularIds: string[] = []): { kind: Exclude<Kind, "main">; items: MenuItem[] }[] {
  return (["side", "drink", "dessert"] as const)
    .map((kind) => ({ kind, items: ofKind(menu, kind, new Set(), popularIds).filter((m) => quickPick(m)).slice(0, 9) }))
    .filter((s) => s.items.length > 0);
}

// Code promo lu dans un QR code : le code seul, ou un lien qui le porte (?code=…, ?promo=…, ou en fin de chemin).
export function promoFromQr(raw: string): string {
  const text = raw.trim();
  try {
    const url = new URL(text);
    const q = url.searchParams.get("code") ?? url.searchParams.get("promo");
    if (q) return q.trim().toUpperCase().slice(0, 30);
    const last = url.pathname.split("/").filter(Boolean).pop();
    return (last ?? "").toUpperCase().slice(0, 30);
  } catch {
    return text.replace(/\s+/g, "").toUpperCase().slice(0, 30);
  }
}
