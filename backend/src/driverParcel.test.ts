import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { PRICE_NEEDED, settlePrice } from "./driverParcel.js";
import { realDb } from "./testing/realDb.js";

// Livraison reçue par un appel au livreur, saisie par lui dans l'appli (POST /api/livreur/parcels), sur une vraie base :
// commande colis déjà à lui, prix de la grille modifiable et signalé, puis étapes normales jusqu'à la livraison.
const SECRET = "s".repeat(64);
let prisma: PrismaClient;

beforeEach(async () => {
  prisma = await realDb();
  await prisma.driver.create({ data: { id: "d1", name: "Kofi", phone: "+22890000001", status: "APPROVED", active: true } });
  await prisma.driver.create({ data: { id: "d2", name: "Afi", phone: "+22890000002", status: "APPROVED", active: true } });
  await prisma.parcelCategory.create({ data: { id: "cat", name: "Colis de test" } });
});

const app = () => createApp(prisma, { frontendOrigin: "https://zedeka.test", zedekaWhatsapp: "", adminPassword: "un-mot-de-passe-solide", adminSecret: SECRET });
const as = (driverId: string) => `Bearer ${issueToken(SECRET, Date.now(), "driver", driverId)}`;
const post = (body: object, driverId = "d1") => request(app()).post("/api/livreur/parcels").set("Authorization", as(driverId)).send(body);

const base = {
  customerName: "Ama Mensah",
  customerPhone: "90 11 22 33",
  pickupAddress: "Boutique Ama, Bè",
  pickupLatitude: 6.13,
  pickupLongitude: 1.22,
  address: "Pharmacie, Tokoin",
  latitude: 6.15,
  longitude: 1.21,
  recipientName: "Yao",
  recipientPhone: "91 44 55 66",
  parcelCategoryId: "cat",
};

describe("prix d'une livraison saisie par le livreur", () => {
  it("grille par défaut ; prix changé ou sans grille : signalé ; ni l'un ni l'autre : refusé", () => {
    expect(settlePrice(1000, undefined)).toEqual({ fee: 1000, driverPriced: false });
    expect(settlePrice(1000, 1000)).toEqual({ fee: 1000, driverPriced: false });
    expect(settlePrice(1000, 1500)).toEqual({ fee: 1500, driverPriced: true });
    expect(settlePrice(null, 2000)).toEqual({ fee: 2000, driverPriced: true });
    expect(settlePrice(null, undefined)).toBeNull();
  });
});

describe("POST /api/livreur/parcels", () => {
  it("aperçu : prix de la grille, rien n'est créé", async () => {
    const res = await post({ ...base, preview: true });
    expect(res.status).toBe(200);
    expect(res.body.gridFee).toBeGreaterThan(0);
    expect(await prisma.order.count()).toBe(0);
  });

  it("crée un colis déjà au livreur, au prix de la grille, visible dans ses courses en cours", async () => {
    const grid = (await post({ ...base, preview: true })).body.gridFee as number;
    const res = await post(base);
    expect(res.status).toBe(201);
    expect(res.body.driverPriced).toBe(false);
    expect(res.body.message.whatsappUrl).toContain("https://wa.me/22890112233");
    expect(res.body.message.text).toContain("https://zedeka.test/commande/");
    const order = await prisma.order.findUniqueOrThrow({ where: { id: res.body.id }, include: { track: true, assignments: true } });
    expect(order).toMatchObject({ type: "PARCEL", source: "DRIVER", createdBy: "Kofi", driverId: "d1", status: "PENDING", deliveryFee: grid, total: grid, customerPhone: "+22890112233", recipientPhone: "+22891445566" });
    expect(order.track).toMatchObject({ gridFee: grid, driverPriced: false });
    expect(order.assignments).toEqual([expect.objectContaining({ driverId: "d1", status: "ACCEPTED" })]);
    const current = await request(app()).get("/api/livreur/current").set("Authorization", as("d1"));
    expect(current.body.active.map((o: { id: string }) => o.id)).toEqual([order.id]);
    // Pas une course attribuée d'office par la répartition.
    expect(current.body.active[0].forced).toBe(false);
  });

  it("prix changé par le livreur : gardé, prix de la grille noté et commande signalée", async () => {
    const grid = (await post({ ...base, preview: true })).body.gridFee as number;
    const res = await post({ ...base, price: grid + 500 });
    expect(res.status).toBe(201);
    expect(res.body.driverPriced).toBe(true);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: res.body.id }, include: { track: true } });
    expect(order.total).toBe(grid + 500);
    expect(order.track).toMatchObject({ gridFee: grid, driverPriced: true });
    // L'équipe le voit dans le détail de la commande.
    const token = issueToken(SECRET, Date.now(), "admin", "admin");
    const detail = await request(app()).get(`/api/admin/orders/${order.id}`).set("Authorization", `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.track).toEqual({ gridFee: grid, driverPriced: true });
  });

  it("sans position sur la carte : le prix convenu est obligatoire", async () => {
    const noMap = { ...base, latitude: undefined, longitude: undefined };
    const refused = await post(noMap);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(PRICE_NEEDED);
    const res = await post({ ...noMap, price: 1500 });
    expect(res.status).toBe(201);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: res.body.id }, include: { track: true } });
    expect(order.total).toBe(1500);
    expect(order.track).toMatchObject({ gridFee: null, driverPriced: true });
  });

  it("même saisie envoyée deux fois : une seule commande ; la clé d'un autre livreur ne la lui donne pas", async () => {
    const clientKey = "k".repeat(24);
    const first = await post({ ...base, clientKey });
    const again = await post({ ...base, clientKey });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(await prisma.order.count()).toBe(1);
    const other = await post({ ...base, clientKey }, "d2");
    expect(other.body.id).not.toBe(first.body.id);
    expect(await prisma.order.count({ where: { driverId: "d2" } })).toBe(0);
  });

  it("champs obligatoires : destinataire et adresse ou position", async () => {
    expect((await post({ ...base, recipientName: "" })).status).toBe(400);
    expect((await post({ ...base, address: "", latitude: undefined, longitude: undefined, price: 1000 })).status).toBe(400);
  });

  it("suit ensuite les étapes normales : récupéré, puis remis avec les espèces", async () => {
    const res = await post({ ...base, price: 1000 });
    const id = res.body.id as string;
    const step = (body: object) => request(app()).post(`/api/livreur/orders/${id}/status`).set("Authorization", as("d1")).send(body);
    expect((await step({ status: "PICKED_UP" })).status).toBe(200);
    const done = await step({ status: "DELIVERED", cashCollected: 1000 });
    expect(done.status).toBe(200);
    const order = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(order.cashCollected).toBe(1000);
    expect(order.handedOverAt).not.toBeNull();
  });
});
