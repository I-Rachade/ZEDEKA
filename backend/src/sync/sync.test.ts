import { createIngredient, recordIngredientMove, setRecipe } from "../kitchenStock.js";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaBetterSQLite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import Database from "better-sqlite3";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations } from "../box/migrate.js";
import { createSyncClient, type SyncClient } from "../box/syncClient.js";
import { adminLocalServersRouter, localServerRouter, pruneSyncLog } from "../routes/localServer.js";
import { realDb } from "../testing/realDb.js";
import { mergeOrderRow } from "./merge.js";
import { journalTriggers } from "./triggers.js";
import { recordManualMove, updateMenuItem } from "../menuStock.js";
import { takeStock } from "../stock.js";
import { checkPin, hashPin } from "../pin.js";
import { createSale } from "../pos.js";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("journal des changements", () => {
  it("les migrations 0141 et suivantes contiennent exactement les déclencheurs générés par src/sync/triggers.ts", () => {
    const sql = ["0141_serveur_local_synchro.sql", "0142_stock_complet.sql", "0143_stock_cuisine.sql", "0144_serveur_local_marchands.sql", "0145_recettes_cuisine.sql"].map((f) => readFileSync(new URL(f, MIGRATIONS), "utf8")).join("\n");
    for (const t of journalTriggers("SyncLog")) expect(sql).toContain(t);
    expect(sql.match(/CREATE TRIGGER/g)?.length).toBe(journalTriggers("SyncLog").length);
  });

  it("le cloud ne note rien pour un restaurant sans serveur local", async () => {
    const prisma = await realDb();
    await prisma.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await prisma.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000001", address: "Bè", zoneId: "z1" } });
    await prisma.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Plats", name: "Riz", price: 2000 } });
    expect(await prisma.syncLog.count()).toBe(0);
    await prisma.boxDevice.create({ data: { restaurantId: "r1" } });
    await prisma.menuItem.update({ where: { id: "m1" }, data: { price: 2500 } });
    expect(await prisma.syncLog.findMany({ select: { ownerId: true, model: true, rowId: true, op: true } })).toEqual([{ ownerId: "r1", model: "MenuItem", rowId: "m1", op: "UPSERT" }]);
    await prisma.$disconnect();
  });
});

describe("fusion d'une commande modifiée des deux côtés", () => {
  it("ne recule jamais, garde l'encaissement, et refuse une annulation après le service", () => {
    const cloud = { id: "o1", status: "CANCELLED", paymentStatus: "UNPAID", cancelledAt: "2026-12-29T10:05:00.000Z", readyAt: null };
    const local = { id: "o1", status: "DELIVERED", paymentStatus: "PAID", counterPaidBy: "Akossiwa", counterPaidAt: "2026-12-29T10:04:00.000Z", readyAt: "2026-12-29T10:00:00.000Z" };
    const { row, lateCancel } = mergeOrderRow(cloud, local, false);
    expect(row).toMatchObject({ status: "DELIVERED", paymentStatus: "PAID", counterPaidBy: "Akossiwa", readyAt: "2026-12-29T10:00:00.000Z", cancelledAt: null });
    expect(lateCancel).toBe(true);
    expect(mergeOrderRow({ status: "READY" }, { status: "CONFIRMED" }, true).row.status).toBe("READY");
    expect(mergeOrderRow({ status: "CONFIRMED" }, { status: "CANCELLED", cancelledAt: "x" }, true).row).toMatchObject({ status: "CANCELLED", cancelledAt: "x" });
  });
});

describe("serveur local ↔ cloud", () => {
  let cloud: PrismaClient;
  let box: PrismaClient;
  let boxDb: Database;
  let client: SyncClient;
  let server: Server;
  let url: string;
  let down = false;

  beforeEach(async () => {
    cloud = await realDb();
    await cloud.zone.create({ data: { id: "z1", name: "Bè", deliveryFee: 500 } });
    await cloud.restaurant.create({ data: { id: "r1", slug: "chez-ama", name: "Chez Ama", phone: "+22890000001", address: "Bè", zoneId: "z1", commissionRate: 15 } });
    await cloud.restaurant.create({ data: { id: "r2", slug: "autre", name: "Autre", phone: "+22890000002", address: "Bè", zoneId: "z1" } });
    await cloud.menuItem.create({ data: { id: "m1", restaurantId: "r1", category: "Plats", name: "Riz", price: 2000 } });
    await cloud.menuItem.create({ data: { id: "m9", restaurantId: "r2", category: "Plats", name: "Autre plat", price: 100 } });

    const app = express();
    app.use(express.json({ limit: "3mb" }));
    app.use("/api", localServerRouter(cloud));
    app.use("/api/admin", adminLocalServersRouter(cloud));
    server = createServer(app);
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const address = server.address();
    url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

    const dir = mkdtempSync(join(tmpdir(), "zedeka-box-"));
    const dbPath = join(dir, "zedeka.db");
    boxDb = new Database(dbPath);
    const schemaVersion = applyMigrations(boxDb, MIGRATIONS);
    down = false;
    const flaky: typeof fetch = (input, init) => (down ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init));
    client = createSyncClient({ dbPath, cloudUrl: url, version: "test", schemaVersion, fetch: flaky });
    box = new PrismaClient({ adapter: new PrismaBetterSQLite3({ url: `file:${dbPath}` }) });
  });

  afterEach(async () => {
    client.close();
    await box.$disconnect();
    boxDb.close();
    await cloud.$disconnect();
    await new Promise((ok) => server.close(ok));
  });

  async function pairBox(owner: { restaurantId: string } | { merchantId: string } = { restaurantId: "r1" }) {
    const res = await fetch(`${url}/api/admin/local-servers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(owner) });
    const { code } = (await res.json()) as { code: string };
    await client.pair(code, "PC de la caisse");
    await client.syncOnce();
  }

  const outbox = () => (boxDb.prepare("SELECT COUNT(*) AS n FROM box_outbox").all() as { n: number }[])[0].n;

  it("appairage avec le code, puis premier téléchargement du seul restaurant concerné", async () => {
    await expect(client.pair("ZZZZZZZZ")).rejects.toThrow(/expiré/);
    await pairBox();
    const status = client.status();
    expect(status).toMatchObject({ paired: true, snapshotDone: true, owner: { kind: "restaurant", id: "r1", name: "Chez Ama" }, lastError: null, pending: 0 });
    expect(await box.restaurant.findMany({ select: { id: true, commissionRate: true } })).toEqual([{ id: "r1", commissionRate: 15 }]);
    expect((await box.menuItem.findMany()).map((m) => m.id)).toEqual(["m1"]);
    expect(await box.zone.count()).toBe(await cloud.zone.count());
    const device = await cloud.boxDevice.findFirstOrThrow();
    expect(device).toMatchObject({ name: "PC de la caisse", pairingCode: null });
    expect(device.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    // Code déjà utilisé : refusé.
    await expect(client.pair("ABCDEFGH")).rejects.toThrow(/déjà relié/);
  });

  it("commande prise sans Internet : gardée sur place, envoyée au retour du réseau, une seule fois", async () => {
    await pairBox();
    down = true;
    await box.order.create({ data: { id: "o1", code: "A1", restaurantId: "r1", zoneId: "z1", customerName: "Comptoir", customerPhone: "", address: "Sur place", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 0, total: 2000, items: { create: [{ id: "i1", menuItemId: "m1", name: "Riz", unitPrice: 2000, quantity: 1 }] } } });
    await client.syncOnce();
    expect(client.status()).toMatchObject({ online: false, pending: 2 });
    expect(client.status().lastError).toBeTruthy();
    expect(await cloud.order.count()).toBe(0);
    down = false;
    await client.syncOnce();
    expect(client.status()).toMatchObject({ online: true, pending: 0, lastError: null });
    expect(await cloud.order.findUnique({ where: { id: "o1" }, include: { items: true } })).toMatchObject({ total: 2000, items: [{ id: "i1", quantity: 1 }] });
    // Lot renvoyé (réponse perdue) : reçu déjà noté, rien n'est appliqué deux fois.
    expect(await cloud.syncReceipt.count()).toBe(2);
    // Le retour du cloud (écho de la commande) ne repart pas vers le cloud.
    await client.syncOnce();
    expect(outbox()).toBe(0);
  });

  it("changement fait sur le cloud : reçu par le serveur local sans être renvoyé", async () => {
    await pairBox();
    await cloud.menuItem.update({ where: { id: "m1" }, data: { price: 2500 } });
    await cloud.menuItem.create({ data: { id: "m2", restaurantId: "r1", category: "Plats", name: "Attiéké", price: 1500 } });
    await cloud.menuItem.update({ where: { id: "m9" }, data: { price: 200 } });
    await client.syncOnce();
    expect((await box.menuItem.findMany({ orderBy: { id: "asc" } })).map((m) => [m.id, m.price])).toEqual([
      ["m1", 2500],
      ["m2", 1500],
    ]);
    expect(outbox()).toBe(0);
  });

  it("même plat modifié des deux côtés pendant une coupure : la modification la plus récente gagne", async () => {
    await pairBox();
    down = true;
    await box.menuItem.update({ where: { id: "m1" }, data: { price: 2100 } });
    await sleep(20);
    await cloud.menuItem.update({ where: { id: "m1" }, data: { price: 2900 } });
    down = false;
    await client.syncOnce();
    expect((await cloud.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(2900);
    expect((await box.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(2900);

    down = true;
    await cloud.menuItem.update({ where: { id: "m1" }, data: { price: 3000 } });
    await sleep(20);
    await box.menuItem.update({ where: { id: "m1" }, data: { price: 3100 } });
    down = false;
    await client.syncOnce();
    expect((await cloud.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(3100);
    expect((await box.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(3100);
  });

  it("commande servie en salle et annulée en ligne pendant la coupure : reste servie et payée", async () => {
    await pairBox();
    await box.order.create({ data: { id: "o1", code: "A1", restaurantId: "r1", zoneId: "z1", customerName: "Table 3", customerPhone: "", address: "Sur place", paymentMethod: "CASH", subtotal: 2000, deliveryFee: 0, total: 2000 } });
    await client.syncOnce();
    down = true;
    await cloud.order.update({ where: { id: "o1" }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    await sleep(10);
    await box.order.update({ where: { id: "o1" }, data: { status: "DELIVERED", deliveredAt: new Date(), paymentStatus: "PAID", counterPaidBy: "Akossiwa" } });
    down = false;
    await client.syncOnce();
    await client.syncOnce();
    for (const db of [cloud, box]) {
      expect(await db.order.findUniqueOrThrow({ where: { id: "o1" } })).toMatchObject({ status: "DELIVERED", paymentStatus: "PAID", counterPaidBy: "Akossiwa", cancelledAt: null });
    }
  });

  it("le serveur local ne touche ni aux réglages de l'équipe ni à un autre restaurant", async () => {
    await pairBox();
    await box.restaurant.update({ where: { id: "r1" }, data: { commissionRate: 0, name: "Chez Ama Bè" } });
    await box.zone.update({ where: { id: "z1" }, data: { deliveryFee: 0 } });
    await client.syncOnce();
    expect(await cloud.restaurant.findUniqueOrThrow({ where: { id: "r1" }, select: { name: true, commissionRate: true } })).toEqual({ name: "Chez Ama Bè", commissionRate: 15 });
    expect((await cloud.zone.findUniqueOrThrow({ where: { id: "z1" } })).deliveryFee).toBe(500);
    // Table du cloud : rien n'est envoyé, et la prochaine version du cloud remplace la valeur locale.
    expect(outbox()).toBe(0);
    await cloud.zone.update({ where: { id: "z1" }, data: { name: "Bè Kpota" } });
    await client.syncOnce();
    expect(await box.zone.findUniqueOrThrow({ where: { id: "z1" }, select: { name: true, deliveryFee: true } })).toEqual({ name: "Bè Kpota", deliveryFee: 500 });

    // Jeton volé, ligne d'un autre restaurant : refusée.
    const token = (boxDb.prepare("SELECT value FROM box_sync_state WHERE key = 'token'").all() as { value: string }[])[0].value;
    const res = await fetch(`${url}/api/sync/push`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ sentAt: new Date().toISOString(), changes: [{ id: "x1", model: "MenuItem", rowId: "m9", op: "UPSERT", at: new Date().toISOString(), data: { id: "m9", restaurantId: "r1", category: "Plats", name: "Volé", price: 1 } }] }),
    });
    expect((await res.json()).rejected[0].reason).toMatch(/autre commerce/);
    expect((await cloud.menuItem.findUniqueOrThrow({ where: { id: "m9" } })).name).toBe("Autre plat");
  });

  it("serveur retiré par l'équipe : plus d'envoi, et il peut être relié à nouveau", async () => {
    await pairBox();
    const device = await cloud.boxDevice.findFirstOrThrow();
    await fetch(`${url}/api/admin/local-servers/${device.id}/revoke`, { method: "POST" });
    await box.menuItem.update({ where: { id: "m1" }, data: { price: 1 } });
    await client.syncOnce();
    expect(client.status()).toMatchObject({ paired: false, revoked: true });
    expect((await cloud.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(2000);
    await pairBox();
    expect(client.status()).toMatchObject({ paired: true, revoked: false, snapshotDone: true });
    expect((await box.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(2000);
  });

  it("stock vendu des deux côtés pendant une coupure : les deux ventes comptent", async () => {
    await updateMenuItem(cloud, "m1", { stock: 20 }, "Gérant");
    await pairBox();
    expect((await box.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).stock).toBe(20);
    down = true;
    // Sur place : 3 vendus et une entrée de 10 ; en ligne : 2 vendus et 1 perte.
    await takeStock(box, [{ menuItemId: "m1", quantity: 3 }], [{ id: "m1", name: "Riz", stock: 20 }]);
    await recordManualMove(box, "r1", "m1", { kind: "RECEIPT", quantity: 10, unitCost: 900 }, "Gérant");
    await takeStock(cloud, [{ menuItemId: "m1", quantity: 2 }], [{ id: "m1", name: "Riz", stock: 20 }]);
    await recordManualMove(cloud, "r1", "m1", { kind: "LOSS", quantity: 1 }, "Équipe");
    down = false;
    await client.syncOnce();
    await client.syncOnce();
    for (const db of [cloud, box]) expect((await db.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).stock).toBe(20 - 3 + 10 - 2 - 1);
    expect(await cloud.menuStockMove.count()).toBe(await box.menuStockMove.count());
    // Inventaire sur place : l'écart est envoyé, pas le chiffre.
    await recordManualMove(box, "r1", "m1", { kind: "INVENTORY", counted: 22 }, "Gérant");
    await client.syncOnce();
    expect((await cloud.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).stock).toBe(22);
    expect(outbox()).toBe(0);
  });

  it("stock de cuisine : ingrédient créé hors ligne, sorties des deux côtés", async () => {
    await pairBox();
    down = true;
    // Sur place, sans Internet : l'huile est créée avec 10 L, achat de 2 bidons de 5 L, 1,5 L sorti en cuisine.
    const oil = await createIngredient(box, "r1", { name: "Huile", unit: "L", quantity: 10, packLabel: "bidon", packSize: 5 }, "Gérant");
    await recordIngredientMove(box, "r1", oil.id, { kind: "PURCHASE", packs: 2, totalCost: 15000 }, "Gérant");
    await recordIngredientMove(box, "r1", oil.id, { kind: "KITCHEN", quantity: 1.5 }, "Caisse");
    down = false;
    await client.syncOnce();
    await client.syncOnce();
    expect((await cloud.ingredient.findUniqueOrThrow({ where: { id: oil.id } })).quantity).toBe(18.5);
    // Une perte notée en ligne et une sortie sur place pendant une nouvelle coupure : les deux comptent.
    down = true;
    await recordIngredientMove(cloud, "r1", oil.id, { kind: "LOSS", quantity: 0.3 }, "Équipe");
    await recordIngredientMove(box, "r1", oil.id, { kind: "KITCHEN", quantity: 2 }, "Caisse");
    down = false;
    await client.syncOnce();
    await client.syncOnce();
    for (const db of [cloud, box]) expect((await db.ingredient.findUniqueOrThrow({ where: { id: oil.id } })).quantity).toBe(16.2);
    expect((await cloud.ingredient.findUniqueOrThrow({ where: { id: oil.id } })).costPrice).toBe(1500);
    expect(outbox()).toBe(0);
    // Recette notée en ligne (2 cl d'huile par riz) : 5 riz vendus sur place, sans Internet, retirent 0,1 L des deux côtés.
    await setRecipe(cloud, "r1", "m1", [{ ingredientId: oil.id, quantity: 0.02 }]);
    await client.syncOnce();
    expect(await box.recipeLine.count()).toBe(1);
    down = true;
    await takeStock(box, [{ menuItemId: "m1", quantity: 5 }], [{ id: "m1", name: "Riz", stock: null }]);
    down = false;
    await client.syncOnce();
    for (const db of [cloud, box]) expect((await db.ingredient.findUniqueOrThrow({ where: { id: oil.id } })).quantity).toBe(16.1);
    expect(outbox()).toBe(0);
  });

  it("marchand : connexion par code PIN sur place, caisse et stock des deux côtés pendant une coupure", async () => {
    for (const n of [1, 2]) {
      await cloud.customer.create({ data: { id: `c${n}`, phone: `+2289100000${n}`, name: `Marchand ${n}`, pinHash: await hashPin(`123${n}`) } });
      await cloud.merchant.create({ data: { id: `mc${n}`, customerId: `c${n}`, shopName: `Boutique ${n}`, phone: `+2289100000${n}`, pickupAddress: "Bè", payoutPhone: "+22891000009" } });
      await cloud.stockItem.create({ data: { id: `s${n}`, merchantId: `mc${n}`, name: "Savon", price: 500, quantity: 7, shopQuantity: 10 } });
    }
    await pairBox({ merchantId: "mc1" });
    expect(client.status()).toMatchObject({ snapshotDone: true, owner: { kind: "merchant", id: "mc1", name: "Boutique 1" }, lastError: null });
    // Seulement ce marchand, avec son code PIN : il se connecte sur place sans SMS.
    const account = await box.customer.findMany();
    expect(account.map((c) => c.id)).toEqual(["c1"]);
    expect(await checkPin("1231", account[0].pinHash!)).toBe(true);
    expect((await box.stockItem.findMany()).map((i) => i.id)).toEqual(["s1"]);
    expect(await box.restaurant.count()).toBe(0);
    // Essais du code PIN sur place : restent sur place.
    await box.customer.update({ where: { id: "c1" }, data: { pinAttempts: 1, lastLoginAt: new Date() } });
    expect(outbox()).toBe(0);

    down = true;
    // Sur place : ticket de 3 savons, nouvel article avec 5 en boutique, nom de la boutique et numéro de versement changés.
    const here = await createSale(box, "mc1", { lines: [{ stockItemId: "s1", quantity: 3 }], discount: 0, method: "CASH", received: 2000 }, "Ama");
    const item = await box.stockItem.create({ data: { merchantId: "mc1", name: "Huile", price: 1500, shopQuantity: 5, quantity: 40 } });
    await box.stockMovement.create({ data: { stockItemId: item.id, merchantId: "mc1", kind: "START", place: "SHOP", quantity: 5 } });
    await box.merchant.update({ where: { id: "mc1" }, data: { shopName: "Boutique Ama", payoutPhone: "+22899999999" } });
    // En ligne, sur le téléphone : ticket de 2 savons (même numéro 1) ; l'équipe reçoit 4 savons à l'entrepôt.
    const online = await createSale(cloud, "mc1", { lines: [{ stockItemId: "s1", quantity: 2 }], discount: 0, method: "FLOOZ", reference: "ABC123" }, "Ama");
    expect([here.sale.number, online.sale.number]).toEqual([1, 1]);
    await cloud.stockItem.update({ where: { id: "s1" }, data: { quantity: { increment: 4 } } });
    down = false;
    await client.syncOnce();
    await client.syncOnce();

    for (const db of [cloud, box]) {
      expect(await db.stockItem.findUniqueOrThrow({ where: { id: "s1" } })).toMatchObject({ shopQuantity: 5, quantity: 11 });
      const sales = await db.posSale.findMany({ orderBy: { number: "asc" }, select: { id: true, number: true } });
      // Les deux tickets sont gardés ; celui fait hors ligne prend le numéro suivant.
      expect(sales).toEqual([
        { id: online.sale.id, number: 1 },
        { id: here.sale.id, number: 2 },
      ]);
      expect(await db.merchant.findUniqueOrThrow({ where: { id: "mc1" } })).toMatchObject({ shopName: "Boutique Ama" });
    }
    // Le numéro de versement et le stock de l'entrepôt restent ceux du cloud.
    expect(await cloud.merchant.findUniqueOrThrow({ where: { id: "mc1" } })).toMatchObject({ payoutPhone: "+22891000009" });
    expect(await box.merchant.findUniqueOrThrow({ where: { id: "mc1" } })).toMatchObject({ payoutPhone: "+22891000009" });
    expect(await cloud.stockItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ shopQuantity: 5, quantity: 0 });
    expect(await cloud.stockMovement.count({ where: { merchantId: "mc1" } })).toBe(await box.stockMovement.count());
    // L'autre marchand n'a pas bougé.
    expect(await cloud.stockItem.findUniqueOrThrow({ where: { id: "s2" } })).toMatchObject({ shopQuantity: 10 });
    expect(outbox()).toBe(0);
  });

  it("journal élagué pendant une longue coupure : le serveur local recharge tout", async () => {
    await pairBox();
    await cloud.menuItem.update({ where: { id: "m1" }, data: { price: 2600 } });
    await cloud.menuItem.update({ where: { id: "m1" }, data: { price: 2700 } });
    await cloud.menuItem.update({ where: { id: "m1" }, data: { price: 2800 } });
    await pruneSyncLog(cloud, new Date(Date.now() + 31 * 24 * 3600 * 1000));
    expect(await cloud.syncLog.count()).toBe(1);
    await client.syncOnce();
    expect((await box.menuItem.findUniqueOrThrow({ where: { id: "m1" } })).price).toBe(2800);
    expect(client.status().snapshotDone).toBe(true);
  });
});
