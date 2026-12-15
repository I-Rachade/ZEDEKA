import type { PrismaClient } from "@prisma/client";

type Variant = { id: string; menuItemId: string; name: string; price: number; sortOrder: number };
type Addon = { id: string; name: string; price: number; group: string | null; imageUrl: string | null; allItems: boolean; available: boolean };

// D1 refuse plus de 100 valeurs dans une requête. Or Prisma lit les variantes et les suppléments d'une carte avec
// « menuItemId IN (…) », une valeur par plat : au-delà d'environ 100 plats, la page du restaurant plantait
// (« too many SQL variables »). Ici, tout est lu par restaurant (une seule valeur), puis rangé plat par plat.
export async function menuRelations(prisma: PrismaClient, restaurantId: string) {
  const [variants, addons] = await Promise.all([
    prisma.menuVariant.findMany({ where: { menuItem: { restaurantId } }, orderBy: { sortOrder: "asc" } }),
    prisma.addon.findMany({
      where: { restaurantId },
      orderBy: [{ group: "asc" }, { name: "asc" }],
      select: { id: true, name: true, price: true, group: true, imageUrl: true, folded: true, allItems: true, available: true, menuItems: { select: { id: true } } },
    }),
  ]);
  const variantsOf = new Map<string, Variant[]>();
  for (const v of variants) variantsOf.set(v.menuItemId, [...(variantsOf.get(v.menuItemId) ?? []), v]);
  const addonsOf = new Map<string, Addon[]>();
  for (const { menuItems, ...a } of addons) for (const m of menuItems) addonsOf.set(m.id, [...(addonsOf.get(m.id) ?? []), a]);
  // Suppléments « tous les plats » (ex. boissons) : ajoutés à chaque plat, sans doublon s'il est aussi coché.
  const everywhere = addons.filter((a) => a.allItems).map(({ menuItems: _, ...a }) => a);
  const withEverywhere = (id: string) => {
    const own = addonsOf.get(id) ?? [];
    return [...own, ...everywhere.filter((a) => !own.some((o) => o.id === a.id))];
  };
  return {
    variants: (menuItemId: string): Variant[] => variantsOf.get(menuItemId) ?? [],
    addons: (menuItemId: string): Addon[] => withEverywhere(menuItemId),
    // Forme publique (carte client, commande manuelle) : id, nom, prix, photo ; suppléments disponibles seulement.
    publicOf(menuItemId: string) {
      return {
        variants: this.variants(menuItemId).map(({ id, name, price }) => ({ id, name, price })),
        addons: this.addons(menuItemId)
          .filter((a) => a.available)
          .map(({ id, name, price, group, imageUrl }) => ({ id, name, price, group, imageUrl })),
      };
    },
  };
}

type PricedAddon = { id: string; name: string; price: number; group: string | null };

// Ajoute à chaque plat les suppléments « tous les plats » du restaurant (ex. boissons), pour calculer le prix d'une
// commande : ils ne sont pas liés plat par plat en base. Lus seulement si le panier en a besoin (un supplément qui
// n'est pas lié au plat, ou un plat avec une rubrique obligatoire ou un nombre de choix).
export async function withShopAddons<T extends { id: string; addons: PricedAddon[]; requiredGroups?: unknown; choiceLimits?: unknown }>(
  prisma: PrismaClient,
  restaurantId: string,
  items: T[],
  cart: { menuItemId: string; addonIds?: string[] }[],
): Promise<T[]> {
  const needed =
    items.some((i) => (Array.isArray(i.requiredGroups) && i.requiredGroups.length > 0) || (Array.isArray(i.choiceLimits) && i.choiceLimits.length > 0)) ||
    cart.some((l) => (l.addonIds ?? []).some((id) => !items.find((i) => i.id === l.menuItemId)?.addons.some((a) => a.id === id)));
  if (!needed) return items;
  const everywhere = await prisma.addon.findMany({
    where: { restaurantId, available: true, allItems: true },
    select: { id: true, name: true, price: true, group: true },
  });
  if (!everywhere.length) return items;
  return items.map((i) => ({ ...i, addons: [...i.addons, ...everywhere.filter((a) => !i.addons.some((o) => o.id === a.id))] }));
}
