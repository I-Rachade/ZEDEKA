import type { PrismaClient } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";

// Modules en option d'un commerce, allumés par l'équipe Zedeka dans le backoffice (fiche du commerce). Éteints par
// défaut : le commerce ne les voit pas et leurs routes répondent 403 (espace commerce) ou 404 (écrans publics).
export const MODULES = {
  kioskEnabled: "La borne de commande n'est pas activée",
  counterEnabled: "La caisse comptoir n'est pas activée",
  reservationsEnabled: "Les réservations ne sont pas activées",
  feedbackEnabled: "La tablette d'avis n'est pas activée",
  whatsappEnabled: "La commande WhatsApp n'est pas activée",
  liveEnabled: "La vente en live n'est pas activée",
  stockEnabled: "La gestion du stock n'est pas activée",
  kitchenStockEnabled: "Le stock de cuisine n'est pas activé",
  watchesEnabled: "Les montres des serveurs ne sont pas activées",
} as const;
export type ModuleKey = keyof typeof MODULES;

// Garde des routes de l'espace commerce : refuse tant que l'équipe n'a pas allumé le module.
export function requireModule(prisma: PrismaClient, me: (res: Response) => string, key: ModuleKey) {
  return async (_req: Request, res: Response, next: NextFunction) => {
    const r = (await prisma.restaurant.findUnique({ where: { id: me(res) }, select: { [key]: true } })) as Record<string, unknown> | null;
    if (r?.[key] !== true) {
      res.status(403).json({ error: `${MODULES[key]} pour votre commerce. Demandez-la à l'équipe Zedeka.`, module: key });
      return;
    }
    next();
  };
}
