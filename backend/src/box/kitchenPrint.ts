import type { PrismaClient } from "@prisma/client";
import type Database from "better-sqlite3";
import { kitchenTicket } from "./escpos.js";
import type { PrinterConfig } from "./config.js";
import { sendToPrinter } from "./printer.js";

// Ticket cuisine automatique : chaque commande acceptée (en cuisine) sort une fois sur l'imprimante de cuisine.
// Les commandes déjà imprimées sont notées dans la table box_printed du serveur local (pas dans le schéma partagé).
// Imprimante éteinte ou sans papier : la commande reste à imprimer et repart au tour suivant.

const WINDOW_MS = 2 * 60 * 60_000; // une commande acceptée il y a plus de 2 h n'est plus imprimée (redémarrage)

export function prepareKitchenTable(db: Database) {
  db.exec("CREATE TABLE IF NOT EXISTS box_printed (order_id TEXT PRIMARY KEY, printed_at TEXT NOT NULL)");
}

type Send = (host: string, port: number, data: Uint8Array) => Promise<void>;

export async function printPendingTickets(prisma: PrismaClient, db: Database, printers: PrinterConfig[], send: Send = sendToPrinter, now = Date.now()) {
  if (!printers.length) return 0;
  const orders = await prisma.order.findMany({
    where: { status: { in: ["CONFIRMED", "PREPARING"] }, restaurantId: { not: null }, confirmedAt: { gte: new Date(now - WINDOW_MS) } },
    select: {
      id: true,
      code: true,
      restaurantId: true,
      createdAt: true,
      fulfillment: true,
      tableNumber: true,
      kioskNumber: true,
      kioskDeviceName: true,
      customerName: true,
      note: true,
      prepMinutes: true,
      items: { select: { name: true, variantName: true, addons: true, quantity: true } },
    },
    orderBy: { confirmedAt: "asc" },
    take: 50,
  });
  if (!orders.length) return 0;
  const done = new Set(
    (db.prepare(`SELECT order_id FROM box_printed WHERE order_id IN (${orders.map(() => "?").join(",")})`).all(...orders.map((o) => o.id)) as { order_id: string }[]).map((r) => r.order_id),
  );
  let printed = 0;
  for (const order of orders) {
    if (done.has(order.id)) continue;
    const targets = printers.filter((p) => !p.restaurantId || p.restaurantId === order.restaurantId);
    if (!targets.length) continue;
    try {
      for (const p of targets) await send(p.host, p.port, kitchenTicket(order, p.width));
      db.prepare("INSERT OR IGNORE INTO box_printed (order_id, printed_at) VALUES (?, ?)").run(order.id, new Date(now).toISOString());
      printed++;
    } catch (e) {
      console.error("Ticket cuisine %s non imprimé : %s", order.code, (e as Error).message);
    }
  }
  return printed;
}
