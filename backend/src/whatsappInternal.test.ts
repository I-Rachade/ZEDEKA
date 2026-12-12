import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import "./zodFr.js";
import { internalRequest } from "./internalRequest.js";
import { orderInput, parcelInput } from "./routes/public.js";
import { EMPTY_BODY, firstError } from "./util.js";
import { NEW_SESSION, step, type BotSession, type Inbound } from "./whatsappBot.js";
import { whatsappCatalog, whatsappDelivery, type OrderPoster } from "./whatsappCatalog.js";

// Échec du 11/12/2026, 21 h 06 : « Je n'ai pas pu enregistrer ta demande. (Champ manquant : ) ».
// Cause : la requête interne du robot vers /api/parcels partait sans Content-Length ; dans le Worker, express.json()
// ne lisait donc pas le corps. Ces tests rejouent le parcours exact et vérifient ce que l'API recevra.
const A = { latitude: 6.236742, longitude: 1.201166 };
const B = { latitude: 6.168345, longitude: 1.204927 };
const text = (t: string): Inbound => ({ type: "text", text: t, point: null });
const choice = (slug: string, t = slug): Inbound => ({ type: "choice", slug, text: t });
const loc = (p: typeof A): Inbound => ({ type: "location", point: p });

// Rejoue la requête comme le Worker l'envoie : en-têtes, longueur et corps relu, puis la validation de la vraie route.
async function received(request: Request) {
  const length = request.headers.get("content-length");
  const raw = await request.text();
  return { length, bytes: new TextEncoder().encode(raw).byteLength, body: JSON.parse(raw) as unknown };
}

const fakePrisma = {
  parcelCategory: { findMany: async () => [{ id: "cat-petit", name: "Petit colis" }] },
  order: { update: async () => ({}) },
  zone: { findMany: async () => [] },
} as unknown as PrismaClient;

describe("robot WhatsApp : la demande arrive entière à l'API", () => {
  it("requête interne : Content-Length présent et égal au corps (accents compris)", async () => {
    const r = await received(internalRequest("https://zedeka.poinderecharge.com/", "/api/parcels", { recipientName: "Kossi Agbéko" }, "+228 71 57 35 47"));
    expect(r.length).not.toBeNull();
    expect(Number(r.length)).toBe(r.bytes);
    expect(r.body).toEqual({ recipientName: "Kossi Agbéko" });
  });

  it("parcours exact : TITIKPINA +228 90 77 11 91, payé par le destinataire → colis valide pour /api/parcels", async () => {
    const sent: { path: string; issues: string | null; length: string | null; bytes: number }[] = [];
    const postOrder: OrderPoster = async (body, phone, path = "/api/orders") => {
      const r = await received(internalRequest("https://zedeka.poinderecharge.com", path, body, phone));
      const parsed = parcelInput.safeParse(r.body);
      sent.push({ path, issues: parsed.success ? null : firstError(parsed.error), length: r.length, bytes: r.bytes });
      return parsed.success ? { status: 200, json: { code: "ZD-COLI-T001", total: 1000 } } : { status: 400, json: { error: firstError(parsed.error) } };
    };
    const delivery = whatsappDelivery(fakePrisma, { postOrder, frontendOrigin: "https://zedeka.poinderecharge.com", notifier: { notify: async () => {} } as never, placeFetcher: async () => new Response("", { status: 503 }) });
    delivery.quoteParcel = async () => ({ km: 9.5, fee: 1000 });

    let s: BotSession = NEW_SESSION;
    let last: Awaited<ReturnType<typeof step>> | null = null;
    const msgs = [text("colis"), loc(A), loc(B), text("TITIKPINA +228 90 77 11 91"), text("Rachade Issaka"), choice("payer:RECIPIENT", "Le destinataire"), choice("confirm:yes", "Confirmer")];
    for (const [i, m] of msgs.entries()) {
      last = await step(s, m, new Date(Date.UTC(2026, 11, 11, 21, 6, i)), async () => null, { delivery, phone: "+22871573547" });
      s = last.session;
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ path: "/api/parcels", issues: null });
    expect(Number(sent[0].length)).toBe(sent[0].bytes);
    expect(last!.replies[0].text).toContain("ZD-COLI-T001");
    expect(last!.handoff).toBeNull();
    expect(s.step).toBe("DONE");
  });

  it("commande de repas : le corps envoyé passe la validation de /api/orders", async () => {
    let issues: string | null = "pas envoyé";
    const postOrder: OrderPoster = async (body, phone, path = "/api/orders") => {
      const r = await received(internalRequest("https://zedeka.poinderecharge.com", path, body, phone));
      const parsed = orderInput.safeParse(r.body);
      issues = parsed.success ? null : firstError(parsed.error);
      return { status: 200, json: { code: "ZD-REPA-T001", total: 2500 } };
    };
    const catalog = whatsappCatalog(fakePrisma, { postOrder, frontendOrigin: "https://zedeka.poinderecharge.com" });
    const placed = await catalog.place({
      restaurantSlug: "chez-ama",
      customerName: "Rachade Issaka",
      customerPhone: "+22871573547",
      drop: B,
      note: "WhatsApp, mot clé REPAS",
      items: [{ menuItemId: "m1", quantity: 2 }],
    });
    expect(issues).toBeNull();
    expect(placed).toMatchObject({ code: "ZD-REPA-T001" });
  });

  it("corps absent : le message le dit, au lieu de « Champ manquant : » sans nom", () => {
    const r = parcelInput.safeParse(undefined);
    expect(r.success).toBe(false);
    expect(firstError(r.error!)).toBe(EMPTY_BODY);
  });
});
