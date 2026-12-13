import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { birdContent, birdSender, signBird } from "./bird.js";
import { silentNotifier } from "./notify.js";
import { NEW_SESSION, setFoodInChat, step, type BotSession, type Inbound, type Reply } from "./whatsappBot.js";
import type { CatItem, CatRestaurant, FoodCatalog, PlaceInput } from "./whatsappFood.js";

// Commande de repas dans la conversation WhatsApp : restaurant, plat avec photo, choix, quantité, position, prénom,
// récapitulatif, puis création de la commande.
const NOON = new Date("2026-12-11T12:00:00Z");
const quote = async () => ({ km: 3, fee: 500 });

const RESTOS: CatRestaurant[] = [
  { id: "r1", slug: "chez-ama", name: "Chez Ama", minOrder: 0, delay: "20–40 min" },
  { id: "r2", slug: "la-terrazza", name: "La Terrazza", minOrder: 5000, delay: "30–45 min" },
];
const item = (id: string, over: Partial<CatItem> = {}): CatItem => ({
  id,
  name: `Plat ${id}`,
  description: null,
  price: 2000,
  category: "Plats",
  imageUrl: null,
  variants: [],
  addons: [],
  requiredGroups: [],
  options: [],
  ...over,
});
const MENU: CatItem[] = [
  item("riz", {
    name: "Riz sauce arachide",
    price: 2500,
    imageUrl: "https://zedeka.poinderecharge.com/photos-plats/chez-ama/riz.jpg",
    variants: [
      { id: "v-petit", name: "Petit", price: 2000 },
      { id: "v-grand", name: "Grand", price: 3000 },
    ],
    addons: [
      { id: "a-alloco", name: "Alloco", price: 500, group: "Accompagnement" },
      { id: "a-frites", name: "Frites", price: 500, group: "Accompagnement" },
      { id: "a-oeuf", name: "Œuf", price: 200, group: null },
      { id: "a-coca", name: "Coca", price: 600, group: "Boissons" },
    ],
    requiredGroups: ["Accompagnement"],
    options: [{ name: "Piment", values: ["Doux", "Fort"] }],
  }),
  item("fufu", { name: "Fufu", price: 1500 }),
];

function fakeCatalog(over: Partial<FoodCatalog> = {}) {
  const placed: PlaceInput[] = [];
  const catalog: FoodCatalog = {
    restaurants: async () => RESTOS,
    menu: async (id) => (id === "r1" ? MENU : [item("pizza", { name: "Pizza", price: 4000, category: "Pizzas" })]),
    quote: async () => ({ km: 4.2, fee: 500 }),
    place: async (input) => {
      placed.push(input);
      return { code: "ZD-ABCD-EFGH", total: 7900, trackUrl: "https://zedeka.poinderecharge.com/commande/ZD-ABCD-EFGH" };
    },
    ...over,
  };
  return { catalog, placed };
}

const text = (t: string): Inbound => ({ type: "text", text: t, point: null });
const choice = (slug: string, t = slug): Inbound => ({ type: "choice", slug, text: t });
const rowsOf = (r: Reply) => ("list" in r ? r.list.sections.flatMap((s) => s.rows) : []);

async function talk(catalog: FoodCatalog, msgs: Inbound[], start: BotSession = NEW_SESSION) {
  let s = start;
  let last: Awaited<ReturnType<typeof step>> | null = null;
  for (const [i, m] of msgs.entries()) {
    last = await step(s, m, new Date(NOON.getTime() + i * 1000), quote, { catalog, phone: "+22890000001" });
    s = last.session;
  }
  return last!;
}

// Commande dans la conversation arrêtée le 13 déc. 2026 ; le parcours reste testé pour pouvoir la rallumer.
beforeAll(() => setFoodInChat(true));
afterAll(() => setFoodInChat(false));

describe("robot WhatsApp : commande de repas", () => {
  it("REPAS montre la liste des restaurants ouverts", async () => {
    const { catalog } = fakeCatalog();
    const r = await talk(catalog, [text("REPAS")]);
    expect(r.session.step).toBe("FOOD_RESTO");
    expect(r.session.keyword).toBe("REPAS");
    const list = r.replies.at(-1)!;
    expect(rowsOf(list).map((x) => x.text)).toEqual(["Chez Ama", "La Terrazza"]);
    expect(rowsOf(list)[1].description).toContain("minimum 5 000 F");
  });

  it("« menu » et « commander » lancent aussi la commande", async () => {
    const { catalog } = fakeCatalog();
    expect((await talk(catalog, [text("menu")])).session.step).toBe("FOOD_RESTO");
    expect((await talk(catalog, [text("Commander")])).session.step).toBe("FOOD_RESTO");
  });

  it("parcours complet : plat avec photo, formule, accompagnement, piment, supplément, quantité, position, prénom, commande créée", async () => {
    const { catalog, placed } = fakeCatalog();
    let r = await talk(catalog, [text("REPAS"), choice("resto:r1", "Chez Ama")]);
    expect(r.session.step).toBe("FOOD_ITEM");
    expect(rowsOf(r.replies[0]).map((x) => x.text)).toContain("Riz sauce arachide");
    expect(rowsOf(r.replies[0]).find((x) => x.slug === "item:riz")!.description).toContain("2 000 F"); // la formule la moins chère

    r = await talk(catalog, [choice("item:riz")], r.session);
    const card = r.replies[0];
    expect("image" in card && card.image).toBe("https://zedeka.poinderecharge.com/photos-plats/chez-ama/riz.jpg");
    expect(card.text).toContain("*Riz sauce arachide*");
    expect(card.text).toContain("dès 2 000 F");

    r = await talk(catalog, [choice("add:riz", "Ajouter"), choice("var:v-grand", "Grand")], r.session);
    expect(rowsOf(r.replies[0]).map((x) => x.text)).toEqual(["Alloco", "Frites"]);
    r = await talk(catalog, [choice("addon:a-alloco", "Alloco")], r.session);
    expect(rowsOf(r.replies[0]).map((x) => x.text)).toEqual(["Doux", "Fort"]);
    r = await talk(catalog, [text("2")], r.session); // « Fort », écrit par son numéro
    const extras = rowsOf(r.replies[0]);
    expect(extras[0].text).toBe("Rien, merci");
    expect(extras.map((x) => x.text)).toEqual(["Rien, merci", "Œuf", "Coca"]);
    r = await talk(catalog, [choice("addon:a-oeuf", "Œuf"), choice("extras:none", "C'est tout")], r.session);
    expect(r.session.step).toBe("FOOD_QTY");
    expect(r.replies[0].text).toContain("3 700 F"); // 3 000 + 500 + 200
    r = await talk(catalog, [choice("qty:2", "2")], r.session);
    expect(r.session.step).toBe("FOOD_CART");
    expect(r.replies[0].text).toContain("2 × Riz sauce arachide (Grand · Alloco · Fort · Œuf) : 7 400 F");

    r = await talk(catalog, [choice("cart:order", "Commander")], r.session);
    expect(r.session.step).toBe("FOOD_DROP");
    r = await talk(catalog, [{ type: "location", point: { latitude: 6.17, longitude: 1.23 } }], r.session);
    expect(r.session.step).toBe("FOOD_NAME");
    r = await talk(catalog, [text("Kossi")], r.session);
    expect(r.session.step).toBe("FOOD_CONFIRM");
    const recap = r.replies[0].text;
    expect(recap).toContain("au nom de Kossi");
    expect(recap).toContain("Livraison (environ 4,2 km) : 500 F");
    expect(recap).toContain("*Total : 7 900 F*");
    expect(recap).toContain("zedeka.poinderecharge.com/conditions");
    expect(r.handoff).toBeNull();

    r = await talk(catalog, [choice("confirm:yes", "Confirmer")], r.session);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({
      restaurantSlug: "chez-ama",
      customerName: "Kossi",
      customerPhone: "+22890000001",
      drop: { latitude: 6.17, longitude: 1.23 },
      note: "Commande WhatsApp · mot clé REPAS",
      items: [{ menuItemId: "riz", quantity: 2, variantId: "v-grand", addonIds: ["a-alloco", "a-oeuf"], choices: ["Fort"] }],
    });
    expect(r.replies[0].text).toContain("ZD-ABCD-EFGH");
    expect(r.replies[0].text).toContain("https://zedeka.poinderecharge.com/commande/ZD-ABCD-EFGH");
    expect(r.session.step).toBe("DONE");
    expect(r.session.pausedUntil!.getTime()).toBeGreaterThan(NOON.getTime()); // la suite va à un humain
    expect(r.handoff).toBeNull(); // la création de la commande prévient déjà l'équipe et le restaurant
  });

  it("carte longue : les rubriques d'abord, avec « Voir plus » et retour", async () => {
    const long = Array.from({ length: 14 }, (_, i) => item(`p${i}`, { name: `Plat ${i}`, category: i < 12 ? `Rubrique ${i}` : "Desserts" }));
    const { catalog } = fakeCatalog({ menu: async () => long });
    let r = await talk(catalog, [text("REPAS"), choice("resto:r1")]);
    expect(r.session.step).toBe("FOOD_CAT");
    let rows = rowsOf(r.replies[0]);
    expect(rows).toHaveLength(10);
    expect(rows.at(-2)!.slug).toBe("more");
    expect(rows.at(-1)!.slug).toBe("back:resto");
    r = await talk(catalog, [choice("more")], r.session);
    rows = rowsOf(r.replies[0]);
    expect(rows[0].text).toBe("Rubrique 8");
    r = await talk(catalog, [choice("cat:Desserts", "Desserts")], r.session);
    expect(r.session.step).toBe("FOOD_ITEM");
    expect(rowsOf(r.replies[0]).map((x) => x.slug)).toEqual(["item:p12", "item:p13", "back:cat"]);
  });

  it("minimum de commande : le robot le dit et reste au panier", async () => {
    const { catalog } = fakeCatalog();
    const r = await talk(catalog, [text("REPAS"), choice("resto:r2"), choice("item:pizza"), choice("add:pizza"), choice("qty:1"), choice("cart:order")]);
    expect(r.session.step).toBe("FOOD_CART");
    expect(r.replies[0].text).toContain("minimum chez La Terrazza est de 5 000 F");
  });

  it("réponse non comprise : le robot redemande, puis passe la main", async () => {
    const { catalog } = fakeCatalog();
    let r = await talk(catalog, [text("REPAS"), text("pizza au chocolat")]);
    expect(r.session.step).toBe("FOOD_RESTO");
    expect(r.replies[0].text).toContain("Je n'ai pas compris");
    r = await talk(catalog, [text("bof"), text("hein"), text("quoi")], r.session);
    expect(r.handoff?.reason).toContain("ne s'en sort pas");
  });

  it("commande refusée par le serveur : message au client et alerte à l'équipe", async () => {
    const { catalog } = fakeCatalog({ place: async () => ({ error: "Le restaurant est momentanément fermé." }) });
    const r = await talk(catalog, [
      text("REPAS"),
      choice("resto:r1"),
      choice("item:fufu"),
      choice("add:fufu"),
      choice("qty:1"),
      choice("cart:order"),
      { type: "location", point: { latitude: 6.17, longitude: 1.23 } },
      text("Ama"),
      choice("confirm:yes"),
    ]);
    expect(r.replies[0].text).toContain("momentanément fermé");
    expect(r.handoff?.reason).toContain("Commande WhatsApp non créée");
    expect(r.handoff?.summary).toContain("Chez Ama");
  });

  it("aucun restaurant avec la commande WhatsApp : l'ancien parcours (l'équipe prend la commande)", async () => {
    const { catalog } = fakeCatalog({ restaurants: async () => [] });
    const r = await talk(catalog, [text("REPAS")]);
    expect(r.session.step).toBe("FOOD_DETAILS");
  });
});

describe("Bird : listes et photos", () => {
  it("liste à dérouler et boutons avec photo", () => {
    expect(birdContent({ text: "Choisis", list: { button: "Restaurants", sections: [{ title: "Ouverts", rows: [{ slug: "resto:r1", text: "Chez Ama" }] }] } })).toEqual({
      interactive: { type: "list", body_text: "Choisis", list: { button_text: "Restaurants", sections: [{ title: "Ouverts", rows: [{ slug: "resto:r1", text: "Chez Ama" }] }] } },
    });
    const c = birdContent({ text: "Riz", image: "https://x/riz.jpg", buttons: [{ slug: "add:riz", text: "Ajouter" }] });
    expect(c.interactive).toMatchObject({ type: "button", header: { type: "image", url: "https://x/riz.jpg" } });
  });

  it("photo refusée par Bird : le message repart sans la photo", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init!.body)));
      return new Response("{}", { status: bodies.length === 1 ? 422 : 202 });
    });
    const send = birdSender({ apiKey: "bk_eu1_x", from: "+22878278744", fetcher: fetcher as unknown as typeof fetch });
    await send("+22890000001", { text: "Riz", image: "https://x/riz.webp", buttons: [{ slug: "add:riz", text: "Ajouter" }] });
    expect(bodies).toHaveLength(2);
    expect((bodies[1].interactive as Record<string, unknown>).header).toBeUndefined();
  });
});

describe("route /api/whatsapp/bird : commande de repas", () => {
  // Heure fixe (jeudi midi, Lomé) : hors horaires, le robot répond par le message d'absence et ces tests échouaient
  // la nuit et tôt le matin.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const SECRET = "whsec_" + btoa("cle-secrete-repas");
  it("le panier est gardé entre deux messages (liste touchée), la commande part par POST /api/orders", async () => {
    const sessions = new Map<string, Record<string, unknown>>();
    const sent: Reply[] = [];
    const posted: { body: Record<string, unknown>; phone: string }[] = [];
    const updates: unknown[] = [];
    const restaurant = { id: "r1", slug: "chez-ama", name: "Chez Ama", active: true, temporarilyClosed: false, closedUntil: null, openingHours: [], minOrderAmount: 0, deliveryTimeMin: 20, deliveryTimeMax: 40 };
    const prisma = {
      settings: { findFirst: async () => ({ id: 1 }) },
      whatsappBotEvent: { create: async ({ data }: { data: { id: string } }) => data },
      whatsappBotSession: {
        findUnique: async ({ where }: { where: { phone: string } }) => sessions.get(where.phone) ?? null,
        upsert: async ({ where, update, create }: { where: { phone: string }; update: object; create: object }) => {
          const row = { ...(sessions.get(where.phone) ?? create), ...(sessions.has(where.phone) ? update : {}), updatedAt: new Date() };
          sessions.set(where.phone, row);
          return row;
        },
      },
      restaurant: {
        findMany: async ({ where }: { where: { whatsappEnabled: boolean } }) => (where.whatsappEnabled ? [restaurant] : []),
        findUnique: async () => ({ latitude: null, longitude: null, zone: null }),
      },
      menuItem: { findMany: async () => [{ id: "fufu", name: "Fufu", description: "Sauce graine", price: 1500, category: "Plats", imageUrl: "/relatif.jpg", options: [], requiredGroups: [], variants: [], addons: [] }] },
      addon: { findMany: async () => [] },
      order: { update: async (a: unknown) => void updates.push(a) },
    } as unknown as PrismaClient;
    const app = createApp(prisma, {
      frontendOrigin: "https://zedeka.poinderecharge.com",
      zedekaWhatsapp: "22878278744",
      notifier: silentNotifier,
      whatsappBot: {
        webhookSecret: SECRET,
        mode: "on",
        testNumbers: [],
        send: async (_to, reply) => void sent.push(reply),
        postOrder: async (body, phone) => (posted.push({ body: body as Record<string, unknown>, phone }), { status: 201, json: { code: "ZD-WXYZ-2345", total: 2000 } }),
      },
    });
    let n = 0;
    const post = async (data: object) => {
      const raw = JSON.stringify({ type: "whatsapp.received", data: { direction: "inbound", from: { phone_number: "+22890000001" }, to: { phone_number: "+22878278744" }, ...data } });
      const id = `m${++n}`;
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = await signBird(SECRET, id, ts, raw);
      return request(app).post("/api/whatsapp/bird").set({ "Content-Type": "application/json", "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }).send(raw);
    };
    const pick = (slug: string, t: string) => post({ interactive_reply: { list: { slug, text: t } } });
    const tap = (slug: string, t: string) => post({ interactive_reply: { button: { slug, text: t } } });

    await post({ text: { body: "REPAS" } });
    expect(rowsOf(sent.at(-1)!).map((r) => r.text)).toEqual(["Chez Ama"]);
    await pick("resto:r1", "Chez Ama");
    await pick("item:fufu", "Fufu");
    expect("image" in sent.at(-1)! && sent.at(-1)!.image).toBeFalsy(); // adresse relative : pas de photo
    await tap("add:fufu", "Ajouter");
    await tap("qty:1", "1");
    expect(JSON.parse(String(sessions.get("+22890000001")!.food)).cart).toHaveLength(1);
    await tap("cart:order", "Commander");
    await post({ location: { latitude: 6.17, longitude: 1.23 } });
    await post({ text: { body: "Ama" } });
    await tap("confirm:yes", "Confirmer");
    expect(posted).toHaveLength(1);
    expect(posted[0].phone).toBe("+22890000001");
    expect(posted[0].body).toMatchObject({ acceptTerms: true, restaurantSlug: "chez-ama", customerName: "Ama", paymentMethod: "CASH", fulfillment: "DELIVERY", latitude: 6.17, longitude: 1.23, items: [{ menuItemId: "fufu", quantity: 1 }] });
    expect(String(posted[0].body.clientKey)).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(updates).toEqual([{ where: { code: "ZD-WXYZ-2345" }, data: { source: "WHATSAPP" } }]);
    expect(sent.at(-1)!.text).toContain("https://zedeka.poinderecharge.com/commande/ZD-WXYZ-2345");
  });
});
