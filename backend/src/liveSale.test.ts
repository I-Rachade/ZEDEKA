import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { liveCommission, liveProspects, liveSaleRouter, syncOpenLives, liveSellable, newLiveCode, priceLiveLines, type LiveReaderClient, type LiveReaderComment } from "./liveSale.js";
import { NEW_SESSION, step, type BotSession, type Inbound } from "./whatsappBot.js";
import { liveCodeOf, type FoodCatalog, type PlaceInput } from "./whatsappFood.js";

// Vente en live : paniers notés par le commerce pendant son live, repris par le robot WhatsApp avec leur code.
const NOON = new Date("2026-12-12T12:00:00Z");

const menuRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Article ${id}`,
  price: 5000,
  category: "Sacs",
  imageUrl: null,
  available: true,
  onSiteOnly: false,
  stock: null,
  options: [],
  requiredGroups: [],
  unitName: null,
  variants: [] as { id: string; name: string; price: number }[],
  sortOrder: 0,
  restaurantId: "r1",
  ...over,
});
const MENU = [
  menuRow("sac", { name: "Sac rouge", price: 7000 }),
  menuRow("robe", { name: "Robe", price: 10000, variants: [{ id: "v-m", name: "M", price: 10000 }, { id: "v-xl", name: "XL", price: 12000 }] }),
  menuRow("pagne", { name: "Pagne", options: [{ name: "Couleur", values: ["Bleu", "Vert"] }] }),
  menuRow("epuise", { stock: 0 }),
  menuRow("boules", { unitName: "boule" }),
];

describe("prix d'un panier de live", () => {
  it("chiffre les lignes avec variante et choix", () => {
    const { lines, amount } = priceLiveLines(
      [
        { menuItemId: "sac", quantity: 2 },
        { menuItemId: "robe", quantity: 1, variantId: "v-xl" },
        { menuItemId: "pagne", quantity: 1, choices: ["Vert"] },
      ],
      MENU,
    );
    expect(amount).toBe(2 * 7000 + 12000 + 5000);
    expect(lines[1]).toMatchObject({ name: "Robe", unit: 12000, variantId: "v-xl", label: "XL" });
    expect(lines[2].choices).toEqual(["Vert"]);
  });

  it("refuse un article épuisé, une variante ou un choix manquant", () => {
    expect(() => priceLiveLines([{ menuItemId: "epuise", quantity: 1 }], MENU)).toThrow(/indisponible/);
    expect(() => priceLiveLines([{ menuItemId: "robe", quantity: 1 }], MENU)).toThrow(/variante/);
    expect(() => priceLiveLines([{ menuItemId: "pagne", quantity: 1, choices: ["Rose"] }], MENU)).toThrow(/Couleur/);
    expect(liveSellable(MENU[4] as never)).toBe(false);
  });

  it("commission du module : 10 % des ventes ; forfait mensuel ou taux bas : 5 % obligatoires", () => {
    expect(liveCommission({ mode: "COMMISSION", commissionRate: 10, monthlyFee: null }, 25000)).toBe(2500);
    expect(liveCommission({ mode: "FIXED", commissionRate: 10, monthlyFee: 5000 }, 25000)).toBe(1250);
    expect(liveCommission({ mode: "COMMISSION", commissionRate: 0, monthlyFee: null }, 25000)).toBe(1250);
  });

  it("code ZK libre", async () => {
    const prisma = { liveCart: { findFirst: async ({ where }: { where: { code: string } }) => (where.code === "ZK1000" ? { id: "x" } : null) } } as unknown as PrismaClient;
    let n = 0;
    const code = await newLiveCode(prisma, NOON, () => (n++ === 0 ? 0 : 0.5));
    expect(code).toBe("ZK5500");
  });

  it("code reconnu dans le message du client", () => {
    expect(liveCodeOf("ZK4821")).toBe("ZK4821");
    expect(liveCodeOf("Bonjour, mon code zk 4821 svp")).toBe("ZK4821");
    expect(liveCodeOf("ZK-4821")).toBe("ZK4821");
    expect(liveCodeOf("ZD-ABCD")).toBeNull();
    expect(liveCodeOf("ZK48210")).toBeNull();
  });
});

describe("robot WhatsApp : panier du live", () => {
  function fakeCatalog(found: Awaited<ReturnType<NonNullable<FoodCatalog["liveCart"]>>>) {
    const placed: PlaceInput[] = [];
    const catalog: FoodCatalog = {
      restaurants: async () => [],
      menu: async () => [],
      quote: async () => ({ km: 3, fee: 500 }),
      place: async (input) => {
        placed.push(input);
        return { code: "ZD-LIVE-0001", total: 14500, trackUrl: "https://zedeka.poinderecharge.com/commande/ZD-LIVE-0001" };
      },
      liveCart: async () => found,
    };
    return { catalog, placed };
  }
  const text = (t: string): Inbound => ({ type: "text", text: t, point: null });
  async function talk(catalog: FoodCatalog, msgs: Inbound[]) {
    let s: BotSession = NEW_SESSION;
    let last: Awaited<ReturnType<typeof step>> | null = null;
    for (const [i, m] of msgs.entries()) {
      last = await step(s, m, new Date(NOON.getTime() + i * 1000), async () => ({ km: 3, fee: 500 }), { catalog, phone: "+22890000001" });
      s = last.session;
    }
    return last!;
  }
  const restaurant = { id: "r1", slug: "mela-store", name: "Mela Store", minOrder: 0, delay: "20–40 min" };
  const lines = [{ menuItemId: "sac", name: "Sac rouge", quantity: 2, unit: 7000, addonIds: [], choices: [], label: "" }];

  it("le code reprend le panier, puis position, prénom et confirmation créent la commande", async () => {
    const { catalog, placed } = fakeCatalog({ code: "ZK4821", restaurant, lines });
    const first = await talk(catalog, [text("Bonjour ZK4821")]);
    expect(first.session.step).toBe("FOOD_DROP");
    expect(first.replies[0].text).toContain("Mela Store");
    expect(first.replies[0].text).toContain("2 × Sac rouge");
    const done = await talk(catalog, [
      text("ZK4821"),
      { type: "location", point: { latitude: 6.17, longitude: 1.23 } },
      text("Akos"),
      { type: "choice", slug: "confirm:yes", text: "Confirmer" },
    ]);
    expect(done.session.step).toBe("DONE");
    expect(placed[0]).toMatchObject({ restaurantSlug: "mela-store", liveCode: "ZK4821", customerName: "Akos" });
    expect(placed[0].note).toContain("Vente en live ZK4821");
    expect(placed[0].items).toEqual([{ menuItemId: "sac", quantity: 2 }]);
  });

  it("numéro laissé : la réponse de l'acheteur reprend son panier sans code, sa position sert d'adresse", async () => {
    const { catalog, placed } = fakeCatalog(null);
    catalog.liveCartByPhone = async (phone) => (phone === "+22890000001" ? { code: "ZK4821", restaurant, lines } : null);
    const hello = await talk(catalog, [text("Bonjour")]);
    expect(hello.session.step).toBe("FOOD_DROP");
    expect(hello.replies[0].text).toContain("2 × Sac rouge");
    const done = await talk(catalog, [{ type: "location", point: { latitude: 6.17, longitude: 1.23 } }, text("Akos"), { type: "choice", slug: "confirm:yes", text: "Confirmer" }]);
    expect(done.session.step).toBe("DONE");
    expect(placed[0]).toMatchObject({ liveCode: "ZK4821", customerName: "Akos" });
  });

  it("code inconnu ou déjà commandé : le robot le dit", async () => {
    const unknown = await talk(fakeCatalog(null).catalog, [text("ZK9999")]);
    expect(unknown.replies[0].text).toContain("Je ne trouve pas le panier ZK9999");
    const used = await talk(fakeCatalog({ error: "Le panier ZK4821 est déjà commandé" }).catalog, [text("ZK4821")]);
    expect(used.replies[0].text).toContain("déjà commandé");
  });
});

describe("onglet Live de l'espace commerce", () => {
  function setup(invite?: (phone: string, vars: { boutique: string; code: string }) => Promise<void>, reader?: (sessionId: string) => LiveReaderClient) {
    const sessions: Record<string, unknown>[] = [];
    const carts: Record<string, unknown>[] = [];
    const comments: Record<string, unknown>[] = [];
    const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
      Object.entries(where).every(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? true : row[k] === v));
    const prisma = {
      restaurant: { findUniqueOrThrow: async () => ({ name: "Mela Store", liveFeeMode: "COMMISSION", liveCommissionRate: 10, liveMonthlyFee: null }) },
      menuItem: { findMany: async () => MENU },
      liveSession: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => sessions.find((s) => matches(s, where)) ?? null,
        findMany: async ({ where }: { where: Record<string, unknown> }) => sessions.filter((s) => matches(s, where)),
        updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          sessions.filter((s) => matches(s, where)).forEach((s) => Object.assign(s, data));
          return { count: 1 };
        },
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const s = { id: `s${sessions.length + 1}`, status: "OPEN", startedAt: NOON, lastSeq: 0, readerStartedAt: null, ...data };
          sessions.push(s);
          return s;
        },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(sessions.find((s) => s.id === where.id)!, data),
      },
      liveCart: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => carts.find((c) => matches(c, where)) ?? null,
        findMany: async ({ where }: { where: Record<string, unknown> }) => carts.filter((c) => matches(c, where)),
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const c = { id: `c${carts.length + 1}`, status: "OPEN", ...data };
          carts.push(c);
          return c;
        },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(carts.find((c) => c.id === where.id)!, data),
        updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          const hit = carts.filter((c) => matches(c, where));
          hit.forEach((c) => Object.assign(c, data));
          return { count: hit.length };
        },
      },
      liveComment: {
        updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          const hit = comments.filter((c) => matches(c, where));
          hit.forEach((c) => Object.assign(c, data));
          return { count: hit.length };
        },
        findMany: async ({ where }: { where: Record<string, unknown> }) => comments.filter((c) => matches(c, where)),
        findFirst: async ({ where }: { where: Record<string, unknown> }) => comments.filter((c) => matches(c, where) && c.phone).at(-1) ?? null,
        createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
          if (data.length * 14 > 100) throw new Error("D1 : trop de valeurs");
          comments.push(...data.map((d, i) => ({ id: `m${comments.length + i + 1}`, ...d })));
          return { count: data.length };
        },
      },
    } as unknown as PrismaClient;
    const app = express();
    app.use(express.json());
    app.use("/live-sales", liveSaleRouter(prisma, () => "r1", { whatsapp: async () => "22878278744", invite, reader }));
    return { app, carts, sessions, comments, prisma };
  }

  it("lancer le live, noter un acheteur, corriger puis annuler son panier", async () => {
    const { app, carts } = setup();
    expect((await request(app).post("/live-sales/carts").send({ buyer: "ama", items: [{ menuItemId: "sac", quantity: 1 }] })).status).toBe(409);
    const s = await request(app).post("/live-sales/sessions").send({ tiktokHandle: "@mela228_store1", itemIds: ["sac", "robe"] });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ tiktokHandle: "mela228_store1", itemIds: ["sac", "robe"] });

    const c = await request(app).post("/live-sales/carts").send({ buyer: "@ama_228", items: [{ menuItemId: "sac", quantity: 2 }] });
    expect(c.status).toBe(201);
    expect(c.body.code).toMatch(/^ZK\d{4}$/);
    expect(c.body).toMatchObject({ buyer: "ama_228", amount: 14000 });

    const fix = await request(app).patch(`/live-sales/carts/${c.body.id}`).send({ items: [{ menuItemId: "robe", quantity: 1, variantId: "v-m" }] });
    expect(fix.body.amount).toBe(10000);
    const bad = await request(app).post("/live-sales/carts").send({ buyer: "kofi", items: [{ menuItemId: "epuise", quantity: 1 }] });
    expect(bad.status).toBe(400);

    await request(app).patch(`/live-sales/carts/${c.body.id}`).send({ status: "CANCELLED" });
    expect(carts[0].status).toBe("CANCELLED");

    const view = await request(app).get("/live-sales");
    expect(view.body.terms).toEqual({ mode: "COMMISSION", commissionRate: 10, monthlyFee: null });
    expect(view.body.products.map((p: { id: string }) => p.id)).toEqual(["sac", "robe", "pagne"]);
    expect(view.body.whatsapp).toBe("22878278744");
  });

  it("un panier commandé ne change plus", async () => {
    const { app, carts } = setup();
    await request(app).post("/live-sales/sessions").send({});
    const c = await request(app).post("/live-sales/carts").send({ buyer: "ama", items: [{ menuItemId: "sac", quantity: 1 }] });
    carts[0].status = "ORDERED";
    const r = await request(app).patch(`/live-sales/carts/${c.body.id}`).send({ items: [{ menuItemId: "sac", quantity: 3 }] });
    expect(r.status).toBe(409);
  });

  it("numéro de l'acheteur : avec son accord, code envoyé sur WhatsApp une seule fois", async () => {
    const sent: { phone: string; vars: { boutique: string; code: string } }[] = [];
    const { app, carts } = setup(async (phone, vars) => {
      sent.push({ phone, vars });
    });
    await request(app).post("/live-sales/sessions").send({});
    const noConsent = await request(app).post("/live-sales/carts").send({ buyer: "ama", buyerPhone: "90 12 34 56", items: [{ menuItemId: "sac", quantity: 1 }] });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.error).toContain("accepte");
    const c = await request(app).post("/live-sales/carts").send({ buyer: "ama", buyerPhone: "90 12 34 56", consent: true, items: [{ menuItemId: "sac", quantity: 1 }] });
    expect(c.status).toBe(201);
    expect(c.body.buyerPhone).toBe("+22890123456");
    expect(c.body.invitedAt).toBeTruthy();
    expect(sent).toEqual([{ phone: "+22890123456", vars: { boutique: "Mela Store", code: c.body.code } }]);
    await request(app).patch(`/live-sales/carts/${c.body.id}`).send({ items: [{ menuItemId: "sac", quantity: 2 }] });
    expect(sent).toHaveLength(1);
    await request(app).post("/live-sales/carts").send({ buyer: "kofi", items: [{ menuItemId: "sac", quantity: 1 }] });
    carts[0].status = "ORDERED";
    carts[0].orderCode = "ZD-1";
    await request(app).post("/live-sales/carts").send({ buyer: "afi", buyerPhone: "91000000", consent: true, items: [{ menuItemId: "robe", quantity: 1, variantId: "v-m" }] });
    const report = await request(app).get("/live-sales/sessions/s1/report");
    expect(report.body.totals).toMatchObject({ carts: 3, ordered: 1, orderedAmount: 14000, open: 2, openAmount: 17000 });
    expect(report.body.toFollowUp.map((c: { buyer: string }) => c.buyer)).toEqual(["kofi"]);
    expect(report.body.waitingWithPhone.map((c: { buyer: string }) => c.buyer)).toEqual(["afi"]);
  });

  it("envoi refusé par WhatsApp : l'erreur est gardée sur le panier", async () => {
    const { app } = setup(async () => {
      throw new Error("Bird 400: template not approved");
    });
    await request(app).post("/live-sales/sessions").send({});
    const c = await request(app).post("/live-sales/carts").send({ buyer: "ama", buyerPhone: "90123456", consent: true, items: [{ menuItemId: "sac", quantity: 1 }] });
    expect(c.status).toBe(201);
    expect(c.body.invitedAt).toBeFalsy();
    expect(c.body.inviteError).toContain("template not approved");
  });

  // Lecteur de live simulé : les commentaires arrivent par lots, comme depuis le conteneur.
  function fakeReader() {
    const calls: string[] = [];
    let queue: LiveReaderComment[] = [];
    let seq = 0;
    let status = "live";
    const client: LiveReaderClient = {
      start: async (handle) => {
        calls.push(`start:${handle}`);
      },
      poll: async (after) => {
        const page = queue.filter((c) => c.seq > after);
        return { status, error: null, lastSeq: seq, restarted: false, comments: page };
      },
      stop: async () => {
        calls.push("stop");
      },
    };
    return {
      calls,
      factory: () => client,
      say: (user: string, text: string) => {
        seq += 1;
        queue = [...queue, { seq, user, nickname: user, text }];
      },
      setStatus: (s: string) => {
        status = s;
      },
    };
  }

  it("lecture automatique : sans compte TikTok ou sans lecteur, refusée", async () => {
    const { app } = setup();
    expect((await request(app).post("/live-sales/sessions").send({ autoRead: true })).status).toBe(400);
    expect((await request(app).post("/live-sales/sessions").send({ autoRead: true, tiktokHandle: "mela" })).status).toBe(409);
  });

  it("lecture automatique : « je prends » crée le panier, un ajout le complète, « annule » l'annule", async () => {
    const r = fakeReader();
    const sent: string[] = [];
    const { app, carts, comments, sessions } = setup(async (phone, vars) => {
      sent.push(`${phone} ${vars.code}`);
    }, r.factory);
    const s = await request(app).post("/live-sales/sessions").send({ tiktokHandle: "@mela", itemIds: ["sac", "robe"], autoRead: true, phoneConsent: true });
    expect(s.status).toBe(201);
    expect(r.calls).toEqual(["start:mela"]);
    expect(s.body.readerStatus).toBe("connecting");

    r.say("ama_228", "bonsoir tout le monde");
    r.say("ama_228", "je prends 2 sacs rouges");
    r.say("kofi", "c'est combien la robe ?");
    r.say("afi", "moi la robe XL 91 23 45 67");
    r.say("yawa", "je veux la robe");
    const sync = await request(app).post(`/live-sales/sessions/${s.body.id}/sync`);
    expect(sync.body).toMatchObject({ status: "live", read: 5, actions: 2 });
    expect(sessions[0].lastSeq).toBe(5);

    expect(carts.map((c) => [c.buyer, c.amount, c.source, c.buyerPhone ?? null])).toEqual([
      ["ama_228", 14000, "AUTO", null],
      ["afi", 12000, "AUTO", "+22891234567"],
    ]);
    expect(sent).toEqual([`+22891234567 ${carts[1].code}`]);
    // « Bonsoir » n'est pas gardé ; la question et la robe sans taille sont à traiter par le vendeur.
    expect(comments.map((c) => [c.buyer, c.intent, c.action])).toEqual([
      ["ama_228", "BUY", "CART"],
      ["kofi", "QUESTION", null],
      ["afi", "BUY", "CART"],
      ["yawa", "BUY", "TODO"],
    ]);

    r.say("ama_228", "ajoute moi aussi la robe M");
    r.say("ama_228", "mon numéro 90 11 22 33");
    r.say("afi", "finalement non j'annule");
    const sync2 = await request(app).post(`/live-sales/sessions/${s.body.id}/sync`);
    expect(sync2.body).toMatchObject({ read: 3, actions: 3 });
    expect(carts[0]).toMatchObject({ amount: 24000, buyerPhone: "+22890112233" });
    expect(carts[1].status).toBe("CANCELLED");
    expect(sent).toHaveLength(2);

    // Rapport : yawa et kofi, sans panier, sont des acheteurs probables à relancer.
    const report = await request(app).get(`/live-sales/sessions/${s.body.id}/report`);
    expect(report.body.prospects.map((p: { buyer: string }) => p.buyer)).toEqual(["yawa", "kofi"]);

    await request(app).post(`/live-sales/sessions/${s.body.id}/stop`);
    expect(r.calls).toEqual(["start:mela", "stop"]);
  });

  it("numéro en commentaire sans annonce du vendeur : ni gardé ni utilisé", async () => {
    const r = fakeReader();
    const sent: string[] = [];
    const { app, carts, comments } = setup(async (phone) => {
      sent.push(phone);
    }, r.factory);
    const s = await request(app).post("/live-sales/sessions").send({ tiktokHandle: "mela", itemIds: ["sac"], autoRead: true });
    r.say("ama", "je prends 90112233");
    await request(app).post(`/live-sales/sessions/${s.body.id}/sync`);
    expect(carts[0]).toMatchObject({ buyer: "ama", amount: 7000, buyerPhone: null });
    expect(comments[0].phone).toBeNull();
    expect(sent).toEqual([]);
  });

  it("rapport : le vendeur note un acheteur sans numéro comme contacté en message privé", async () => {
    const { app, carts } = setup();
    const s = await request(app).post("/live-sales/sessions").send({});
    await request(app).post("/live-sales/carts").send({ buyer: "ama", items: [{ menuItemId: "sac", quantity: 1 }] });
    const before = await request(app).get(`/live-sales/sessions/${s.body.id}/report`);
    expect(before.body.toFollowUp.map((c: { buyer: string }) => c.buyer)).toEqual(["ama"]);
    expect((await request(app).post(`/live-sales/sessions/${s.body.id}/contacted`).send({ buyer: "@ama" })).body).toEqual({ ok: true });
    expect(carts[0].contactedAt).toBeInstanceOf(Date);
    await request(app).post(`/live-sales/sessions/${s.body.id}/contacted`).send({ buyer: "ama", done: false });
    expect(carts[0].contactedAt).toBeNull();
    expect((await request(app).post(`/live-sales/sessions/${s.body.id}/contacted`).send({ buyer: "personne" })).status).toBe(404);
  });

  it("arrière-plan : la tâche planifiée lit le live même onglet fermé", async () => {
    const r = fakeReader();
    const { app, carts, prisma } = setup(undefined, r.factory);
    await request(app).post("/live-sales/sessions").send({ tiktokHandle: "mela", itemIds: ["sac"], autoRead: true });
    r.say("ama", "je prends le sac rouge");
    expect(await syncOpenLives(prisma, { reader: r.factory })).toBe(1);
    expect(carts.map((c) => c.buyer)).toEqual(["ama"]);
    // Déjà lu : rien en double.
    expect(await syncOpenLives(prisma, { reader: r.factory })).toBe(0);
    expect(carts).toHaveLength(1);
  });

  it("live pas encore commencé : nouvel essai de connexion après 30 secondes", async () => {
    const r = fakeReader();
    const { app, sessions } = setup(undefined, r.factory);
    const s = await request(app).post("/live-sales/sessions").send({ tiktokHandle: "mela", autoRead: true });
    r.setStatus("offline");
    await request(app).post(`/live-sales/sessions/${s.body.id}/sync`);
    expect(r.calls).toEqual(["start:mela"]);
    sessions[0].readerStartedAt = new Date(Date.now() - 31_000);
    const sync = await request(app).post(`/live-sales/sessions/${s.body.id}/sync`);
    expect(sync.body.status).toBe("offline");
    expect(r.calls).toEqual(["start:mela", "start:mela"]);
  });
});

describe("rapport : acheteurs probables", () => {
  it("sans panier, les plus décidés d'abord", () => {
    const c = (buyer: string, intent: string, phone: string | null = null) => ({ buyer, nickname: buyer, text: "…", intent, phone, action: null });
    const list = liveProspects([c("kofi", "QUESTION"), c("ama", "BUY"), c("yao", "BUY", "+22890000000"), c("eli", "OTHER"), c("afi", "BUY")], [{ buyer: "afi" }]);
    expect(list.map((p) => [p.buyer, p.phone])).toEqual([
      ["yao", "+22890000000"],
      ["ama", null],
      ["kofi", null],
    ]);
  });
});
