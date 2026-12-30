import type { PrismaClient } from "@prisma/client";

// Kit « Commandez chez nous » (plan 2027, phase 1, module F) : chaque commerce reçoit un lien et une affiche QR vers
// sa propre page. Les commandes qui en viennent sont marquées (Order.via) pour lui montrer ce que le kit rapporte.
export const DIRECT_VIA = ["QR", "LIEN"] as const;
export type DirectVia = (typeof DIRECT_VIA)[number];

export type DirectStats = { days: number; qr: number; link: number; other: number; directSales: number };

type Row = { via: string | null; status: string; subtotal: number };

// Commandes non annulées des `days` derniers jours, par origine ; ventes (sous-total) des commandes directes.
export function summarizeDirect(rows: Row[], days: number): DirectStats {
  const kept = rows.filter((r) => r.status !== "CANCELLED");
  const qr = kept.filter((r) => r.via === "QR");
  const link = kept.filter((r) => r.via === "LIEN");
  return {
    days,
    qr: qr.length,
    link: link.length,
    other: kept.length - qr.length - link.length,
    directSales: [...qr, ...link].reduce((sum, r) => sum + r.subtotal, 0),
  };
}

export async function directStats(prisma: PrismaClient, restaurantId: string, days = 30, now = new Date()): Promise<DirectStats> {
  const rows = await prisma.order.findMany({
    where: { restaurantId, type: "FOOD", createdAt: { gte: new Date(now.getTime() - days * 86_400_000) } },
    select: { via: true, status: true, subtotal: true },
  });
  return summarizeDirect(rows, days);
}
