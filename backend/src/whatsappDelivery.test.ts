import { describe, expect, it } from "vitest";
import { NEW_SESSION, recipientOf, step, type BotSession, type DeliveryCatalog, type Inbound, type ParcelInput, type RideInput } from "./whatsappBot.js";

// Colis et courses créés par le robot après le « Confirmer » du client, sans validation de l'équipe.
const NOON = new Date("2026-12-11T12:00:00Z");
const quote = async () => ({ km: 3, fee: 500 });
const A = { latitude: 6.2256, longitude: 1.1931 };
const B = { latitude: 6.1683, longitude: 1.2049 };
const text = (t: string): Inbound => ({ type: "text", text: t, point: null });
const choice = (slug: string, t = slug): Inbound => ({ type: "choice", slug, text: t });
const loc = (p: typeof A): Inbound => ({ type: "location", point: p });

function fake(over: Partial<DeliveryCatalog> = {}) {
  const parcels: ParcelInput[] = [];
  const rides: RideInput[] = [];
  const delivery: DeliveryCatalog = {
    quoteParcel: async () => ({ km: 8, fee: 1000 }),
    placeParcel: async (i) => (parcels.push(i), { code: "ZD-COLI-S234", total: 1000, trackUrl: "https://zedeka.poinderecharge.com/commande/ZD-COLI-S234" }),
    quoteRide: async () => ({ km: 7.5, fee: 1200 }),
    placeRide: async (i) => (rides.push(i), { code: "ZR-ABCD", total: 1200, trackUrl: "" }),
    ...over,
  };
  return { delivery, parcels, rides };
}

async function talk(delivery: DeliveryCatalog, msgs: Inbound[], start: BotSession = NEW_SESSION) {
  let s = start;
  let last: Awaited<ReturnType<typeof step>> | null = null;
  for (const [i, m] of msgs.entries()) {
    last = await step(s, m, new Date(NOON.getTime() + i * 1000), quote, { delivery, phone: "+22890000001" });
    s = last.session;
  }
  return last!;
}

describe("robot WhatsApp : colis et course créés directement", () => {
  it("colis : positions, destinataire, prénom, qui paie, récapitulatif, colis créé sans alerte « à confirmer »", async () => {
    const { delivery, parcels } = fake();
    let r = await talk(delivery, [text("COLIS"), loc(A), loc(B), text("Taoufik 77 39 01 65, fragile")]);
    expect(r.session.step).toBe("ASK_NAME");
    r = await talk(delivery, [text("Rachade")], r.session);
    expect(r.session.step).toBe("ASK_PAYER");
    r = await talk(delivery, [choice("payer:RECIPIENT", "Le destinataire")], r.session);
    expect(r.session.step).toBe("CONFIRM");
    const recap = r.replies[0].text;
    expect(recap).toContain("Colis envoyé par Rachade");
    expect(recap).toContain("Destinataire : Taoufik, 77390165 (fragile)");
    expect(recap).toContain("Prix : 1 000 F (environ 8 km)");
    expect(recap).toContain("par le destinataire, à la livraison");
    expect(r.handoff).toBeNull();

    r = await talk(delivery, [choice("confirm:yes", "Confirmer")], r.session);
    expect(parcels).toEqual([
      {
        senderName: "Rachade",
        senderPhone: "+22890000001",
        pickup: A,
        drop: B,
        recipientName: "Taoufik",
        recipientPhone: "77390165",
        note: "fragile · WhatsApp, mot clé COLIS",
        payer: "RECIPIENT",
      },
    ]);
    expect(r.replies[0].text).toContain("ZD-COLI-S234");
    expect(r.replies[0].text).toContain("https://zedeka.poinderecharge.com/commande/ZD-COLI-S234");
    expect(r.handoff).toBeNull(); // Jacqueline n'a rien à accepter
    expect(r.session.step).toBe("DONE");
  });

  it("destinataire sans numéro : le robot redemande", async () => {
    const { delivery } = fake();
    const r = await talk(delivery, [text("COLIS"), loc(A), loc(B), text("Kossi, appeler avant")]);
    expect(r.session.step).toBe("PARCEL_DETAILS");
    expect(r.replies[0].text).toContain("nom et le numéro");
  });

  it("course Zed : départ, arrivée, prénom, confirmer", async () => {
    const { delivery, rides } = fake();
    let r = await talk(delivery, [text("COURSE"), loc(A), loc(B), text("Ama")]);
    expect(r.session.step).toBe("CONFIRM");
    expect(r.replies[0].text).toContain("Prix : 1 200 F (environ 7,5 km)");
    r = await talk(delivery, [text("oui")], r.session);
    expect(rides).toEqual([{ name: "Ama", phone: "+22890000001", from: A, to: B }]);
    expect(r.replies[0].text).toContain("ZR-ABCD");
    expect(r.handoff).toBeNull();
  });

  it("annuler au récapitulatif : rien n'est créé", async () => {
    const { delivery, rides } = fake();
    const r = await talk(delivery, [text("COURSE"), loc(A), loc(B), text("Ama"), choice("confirm:cancel", "Annuler")]);
    expect(rides).toEqual([]);
    expect(r.session.step).toBe("DONE");
  });

  it("refus du serveur : message au client et alerte à l'équipe", async () => {
    const { delivery } = fake({ placeRide: async () => ({ error: "Les courses ne sont pas encore ouvertes" }) });
    const r = await talk(delivery, [text("COURSE"), loc(A), loc(B), text("Ama"), choice("confirm:yes")]);
    expect(r.replies[0].text).toContain("pas encore ouvert");
    expect(r.handoff?.reason).toContain("Course WhatsApp non créé");
  });

  it("lecture du destinataire", () => {
    expect(recipientOf("Kossi Mensah +228 90 12 34 56 appeler avant")).toEqual({ name: "Kossi Mensah", phone: "90123456", note: "appeler avant" });
    expect(recipientOf("Nom : Ama\nNuméro : 91-22-33-44")).toEqual({ name: "Ama", phone: "91223344", note: null });
    expect(recipientOf("90123456")).toBeNull(); // pas de nom
    expect(recipientOf("Ama 1234")).toBeNull();
  });
});

describe("robot WhatsApp : récapitulatif avec les quartiers", () => {
  it("colis : « Trajet : Agoè Assiyéyé vers Adidogomé » au lieu des liens", async () => {
    const names = new Map([[A.latitude, "Agoè Assiyéyé"], [B.latitude, "Adidogomé"]]);
    const { delivery } = fake({ placeName: async (p) => names.get(p.latitude) ?? null });
    const r = await talk(delivery, [text("COLIS"), loc(A), loc(B), text("Kossi 90 12 34 56"), text("Ama"), choice("payer:SENDER", "Moi")]);
    expect(r.session.step).toBe("CONFIRM");
    expect(r.replies[0].text).toContain("Trajet : Agoè Assiyéyé vers Adidogomé");
    expect(r.replies[0].text).not.toContain("maps.google.com");
  });

  it("quartier inconnu : le lien reste, pour ne rien perdre", async () => {
    const { delivery } = fake({ placeName: async (p) => (p.latitude === A.latitude ? "Agoè Assiyéyé" : null) });
    const r = await talk(delivery, [text("COURSE"), loc(A), loc(B), text("Ama")]);
    expect(r.replies[0].text).toContain("Trajet : Agoè Assiyéyé vers https://maps.google.com/?q=6.168300,1.204900");
  });
});
