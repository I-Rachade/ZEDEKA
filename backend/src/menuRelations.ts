import type { PrismaClient } from "@prisma/client";

type Variant = { id: string; menuItemId: string; name: string; price: number; sortOrder: number };
type Addon = { id: string; name: string; price: number; group: string | null; available: boolean };

// D1 refuse plus de 100 valeurs dans une requête. Or Prisma lit les variantes et les suppléments d'une carte avec
// « menuItemId IN (…) », une valeur par plat : au-delà d'environ 100 plats, la page du restaurant plantait
// (« too many SQL variables »). Ici, tout est lu par restaurant (une seule valeur), puis rangé plat par plat.
export async function menuRelations(prisma: PrismaClient, restaurantId: string) {
  const [variants, addons] = await Promise.all([
    prisma.menuVariant.findMany({ where: { menuItem: { restaurantId } }, orderBy: { sortOrder: "asc" } }),
    prisma.addon.findMany({
      where: { restaurantId },
      orderBy: [{ group: "asc" }, { name: "asc" }],
      select: { id: true, name: true, price: true, group: true, available: true, menuItems: { select: { id: true } } },
    }),
  ]);
  const variantsOf = new Map<string, Variant[]>();
  for (const v of variants) variantsOf.set(v.menuItemId, [...(variantsOf.get(v.menuItemId) ?? []), v]);
  const addonsOf = new Map<string, Addon[]>();
  for (const { menuItems, ...a } of addons) for (const m of menuItems) addonsOf.set(m.id, [...(addonsOf.get(m.id) ?? []), a]);
  return {
    variants: (menuItemId: string): Variant[] => variantsOf.get(menuItemId) ?? [],
    addons: (menuItemId: string): Addon[] => addonsOf.get(menuItemId) ?? [],
    // Forme publique (carte client, commande manuelle) : id, nom, prix ; suppléments disponibles seulement.
    publicOf(menuItemId: string) {
      return {
        variants: this.variants(menuItemId).map(({ id, name, price }) => ({ id, name, price })),
        addons: this.addons(menuItemId)
          .filter((a) => a.available)
          .map(({ id, name, price, group }) => ({ id, name, price, group })),
      };
    },
  };
}
