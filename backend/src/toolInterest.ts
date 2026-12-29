import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

// Outils annoncés « Bientôt » dans les espaces boutique et restaurant, et dans l'appli client (Boutiques, Solde) (écrans validés le 25 décembre 2026).
export const TOOLS = {
  LIVE: "Vente en live",
  WAREHOUSE: "Entrepôt Zedeka",
  WALLET: "Solde Zedeka",
  FEEDBACK: "Avis des clients",
  RESERVATIONS: "Réservations",
  REELS: "Vidéos Nouveautés",
  SHOPS: "Boutiques",
  CHALLENGES: "Défis et bonus",
  MISSIONS: "Missions (gaz, lessive…)",
  STOCK: "Gestion du stock",
  KITCHEN_STOCK: "Stock de cuisine",
} as const;
export type ToolCode = keyof typeof TOOLS;
export const toolInput = z.object({ tool: z.enum(Object.keys(TOOLS) as [ToolCode, ...ToolCode[]]) });

type Partner = { type: "MERCHANT" | "RESTAURANT" | "CUSTOMER" | "DRIVER"; id: string; name: string; phone: string | null };

// Outils déjà demandés par ce commerce.
export async function interestsOf(prisma: PrismaClient, type: Partner["type"], id: string) {
  const rows = await prisma.toolInterest.findMany({ where: { partnerType: type, partnerId: id }, select: { tool: true } });
  return rows.map((r) => r.tool);
}

// Noter l'intérêt : une seule ligne par commerce et par outil, un second appui ne fait rien.
export async function noteInterest(prisma: PrismaClient, p: Partner, tool: ToolCode) {
  await prisma.toolInterest.upsert({
    where: { partnerType_partnerId_tool: { partnerType: p.type, partnerId: p.id, tool } },
    create: { partnerType: p.type, partnerId: p.id, partnerName: p.name, phone: p.phone, tool },
    update: {},
  });
  return interestsOf(prisma, p.type, p.id);
}

// Pour l'admin : par outil, les commerces qui attendent, du plus récent au plus ancien.
export async function interestsByTool(prisma: PrismaClient) {
  const rows = await prisma.toolInterest.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
  return (Object.keys(TOOLS) as ToolCode[])
    .map((code) => ({
      code,
      label: TOOLS[code],
      partners: rows
        .filter((r) => r.tool === code)
        .map((r) => ({ type: r.partnerType, id: r.partnerId, name: r.partnerName, phone: r.phone, at: r.createdAt.toISOString() })),
    }))
    .filter((t) => t.partners.length > 0);
}
