import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

// Ordre de la carte choisi dans l'admin ou l'espace restaurant : la liste des plats, rubrique par rubrique, dans
// l'ordre voulu. Chaque plat reçoit sa place (0, 1, 2…) ; les rubriques suivent l'ordre de leur premier plat sur la
// page client. Les plats absents de la liste (ajoutés entre-temps) passent après, dans leur ordre actuel.

export const menuOrderInput = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(1000) });

// D1 accepte 100 valeurs par requête : 30 plats (3 valeurs chacun) + le restaurant par requête.
const CHUNK = 30;

export async function saveMenuOrder(prisma: PrismaClient, restaurantId: string, ids: string[]) {
  const current = await prisma.menuItem.findMany({
    where: { restaurantId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, sortOrder: true },
  });
  const known = new Set(current.map((m) => m.id));
  const wanted = [...new Set(ids)].filter((id) => known.has(id));
  const ordered = [...wanted, ...current.map((m) => m.id).filter((id) => !wanted.includes(id))];
  const before = new Map(current.map((m) => [m.id, m.sortOrder]));
  const changes = ordered.map((id, i) => [id, i] as const).filter(([id, i]) => before.get(id) !== i);
  for (let start = 0; start < changes.length; start += CHUNK) {
    const part = changes.slice(start, start + CHUNK);
    await prisma.$executeRawUnsafe(
      `UPDATE "MenuItem" SET "sortOrder" = CASE "id" ${part.map(() => "WHEN ? THEN ?").join(" ")} END ` +
        `WHERE "restaurantId" = ? AND "id" IN (${part.map(() => "?").join(", ")})`,
      ...part.flat(),
      restaurantId,
      ...part.map(([id]) => id),
    );
  }
  return { updated: changes.length };
}
