import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { issueLiveTicket } from "../live.js";
import { realDb } from "../testing/realDb.js";
import { backupDue, backupName, backupNow } from "./backup.js";
import { loadConfig, loadSecret } from "./config.js";
import { ascii, kitchenTicket, ticketTitle, wrap } from "./escpos.js";
import { prepareKitchenTable, printPendingTickets } from "./kitchenPrint.js";
import { createLocalHub, type LocalHub } from "./localHub.js";

const tmp = () => mkdtempSync(join(tmpdir(), "zedeka-box-"));

describe("tickets ESC/POS", () => {
  const order = {
    code: "ZD-AB12",
    createdAt: new Date("2026-12-29T12:05:00Z"),
    fulfillment: "PICKUP",
    tableNumber: 7,
    kioskNumber: null,
    customerName: "Kossi",
    note: "Sans piment, s'il vous plaît",
    prepMinutes: 15,
    items: [{ name: "Poulet braisé", variantName: "Grand", addons: [{ name: "Alloco", price: 500 }], quantity: 2 }],
  };

  it("enlève les accents et coupe les lignes", () => {
    expect(ascii("Poulet braisé « maison »")).toBe('Poulet braise "maison"');
    expect(wrap("un deux trois quatre", 9)).toEqual(["un deux", "trois", "quatre"]);
  });

  it("titre : table, borne, à emporter ou livraison", () => {
    expect(ticketTitle({ fulfillment: "PICKUP", tableNumber: 7, kioskNumber: null })).toBe("TABLE 7");
    expect(ticketTitle({ fulfillment: "PICKUP", tableNumber: null, kioskNumber: 12 })).toBe("BORNE No 12");
    expect(ticketTitle({ fulfillment: "DELIVERY", tableNumber: null, kioskNumber: null })).toBe("LIVRAISON");
  });

  it("ticket cuisine : plats, suppléments, note, coupe du papier", () => {
    const bytes = kitchenTicket(order, 32);
    const text = Buffer.from(bytes).toString("latin1");
    expect(text).toContain("TABLE 7");
    expect(text).toContain("2 x Poulet braise");
    expect(text).toContain("+ Alloco");
    expect(text).toContain("Sans piment");
    expect([...bytes.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0x03]);
    expect([...bytes].every((b) => b < 0x80)).toBe(true);
  });
});

describe("temps réel local", () => {
  let hub: LocalHub;
  let close: () => void = () => {};
  afterEach(() => close());

  it("signale le changement aux écrans abonnés au canal, et répond au signe de vie", async () => {
    hub = createLocalHub(() => "secret-de-test");
    const server = createServer().on("upgrade", (req, socket, head) => hub.handleUpgrade(req, socket, head));
    await new Promise<void>((r) => server.listen(0, r));
    close = () => (hub.close(), server.close());
    const port = (server.address() as AddressInfo).port;
    const ticket = issueLiveTicket("secret-de-test", ["restaurant:r1", "presence:restaurant"]);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live?t=${encodeURIComponent(ticket)}`);
    await new Promise((r) => ws.once("open", r));
    const messages: string[] = [];
    ws.on("message", (m) => messages.push(m.toString()));

    expect(hub.counts().restaurant).toBe(1);
    expect(hub.publish(["restaurant:r2"])).toBe(0);
    expect(hub.publish(["restaurant:r1", "presence:restaurant"])).toBe(1);
    ws.send("ping");
    await new Promise((r) => setTimeout(r, 100));
    expect(messages).toEqual([JSON.stringify({ t: "changed", c: "restaurant:r1" }), "pong"]);
    ws.close();
  });

  it("refuse un ticket signé avec un autre secret", async () => {
    hub = createLocalHub(() => "secret-de-test");
    const server = createServer().on("upgrade", (req, socket, head) => hub.handleUpgrade(req, socket, head));
    await new Promise<void>((r) => server.listen(0, r));
    close = () => (hub.close(), server.close());
    const port = (server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live?t=${encodeURIComponent(issueLiveTicket("autre", ["restaurant:r1"]))}`);
    const error = await new Promise<Error>((r) => ws.once("error", r));
    expect(error.message).toContain("401");
  });
});

describe("tickets cuisine automatiques", () => {
  it("imprime une fois chaque commande acceptée, et réessaie si l'imprimante ne répond pas", async () => {
    const prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", slug: "le-palmier", name: "Le Palmier", phone: "+22890000000", address: "Bè", zoneId: "z1", openingHours: "[]" } });
    await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Plats", name: "Poulet braisé", price: 3000 } });
    const now = Date.now();
    const order = (id: string, status: "CONFIRMED" | "PENDING") =>
      prisma.order.create({
        data: {
          id,
          code: `ZD-${id}`,
          restaurantId: "r1",
          zoneId: "z1",
          fulfillment: "PICKUP",
          tableNumber: 4,
          customerName: "Ama",
          customerPhone: "+22890000001",
          address: "Sur place",
          paymentMethod: "CASH",
          subtotal: 3000,
          deliveryFee: 0,
          total: 3000,
          status,
          confirmedAt: status === "CONFIRMED" ? new Date(now - 60_000) : null,
          items: { create: [{ menuItemId: "m1", name: "Poulet braisé", unitPrice: 3000, quantity: 1 }] },
        },
      });
    await order("A1", "CONFIRMED");
    await order("A2", "PENDING");

    const db = new Database(":memory:");
    prepareKitchenTable(db);
    const printers = [{ name: "Cuisine", host: "192.168.1.50", port: 9100, width: 48 as const }];
    const sent: string[] = [];
    let up = false;
    const send = async (host: string, _port: number, data: Uint8Array) => {
      if (!up) throw new Error("hors tension");
      sent.push(`${host} ${Buffer.from(data).toString("latin1").includes("TABLE 4")}`);
    };

    expect(await printPendingTickets(prisma, db, printers, send, now)).toBe(0); // imprimante éteinte
    up = true;
    expect(await printPendingTickets(prisma, db, printers, send, now)).toBe(1);
    expect(await printPendingTickets(prisma, db, printers, send, now)).toBe(0); // déjà imprimée
    expect(sent).toEqual(["192.168.1.50 true"]);
    db.close();
  });
});

describe("réglages et sauvegardes", () => {
  it("crée box.json et un secret au premier démarrage, puis les relit", () => {
    const dir = tmp();
    expect(loadConfig(dir).printers).toEqual([]);
    const secret = loadSecret(dir);
    expect(secret.length).toBeGreaterThan(30);
    expect(loadSecret(dir)).toBe(secret);
    writeFileSync(join(dir, "box.json"), JSON.stringify({ name: "Le Palmier", printers: [{ name: "Cuisine", host: "192.168.1.50" }] }));
    expect(loadConfig(dir).printers[0]).toMatchObject({ port: 9100, width: 48 });
  });

  it("sauvegarde la base chaque nuit, sur le disque et la clé, et garde les dernières copies", async () => {
    const dir = tmp();
    const usb = tmp();
    const db = new Database(join(dir, "zedeka.db"));
    db.exec("CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (42);");
    const day = new Date("2026-12-29T03:10:00Z");
    expect(backupDue(dir, 3, day)).toBe(true);
    expect(backupDue(dir, 3, new Date("2026-12-29T02:00:00Z"))).toBe(false);
    for (let d = 20; d <= 29; d++) await backupNow(db, dir, { backupDir: usb, keep: 3 }, new Date(`2026-12-${d}T03:10:00Z`));
    expect(backupDue(dir, 3, day)).toBe(false);
    expect(readdirSync(join(dir, "sauvegardes")).sort()).toEqual(["zedeka-2026-12-27.db", "zedeka-2026-12-28.db", "zedeka-2026-12-29.db"]);
    expect(readdirSync(usb).sort()).toContain(backupName(day));
    const copy = new Database(join(usb, backupName(day)));
    expect((copy.prepare("SELECT x FROM t").all() as { x: number }[])[0].x).toBe(42);
    copy.close();
    db.close();
  });
});
