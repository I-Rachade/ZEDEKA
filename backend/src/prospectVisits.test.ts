import express from "express";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { importSql, listDay, parseDailyList, sectionDay, visitState } from "./prospectVisits.js";
import { adminCrmRouter } from "./routes/adminCrm.js";

const LIST = `# Zedeka · liste de prospection du mercredi 9 décembre 2026

Source : test.

## Script de visite (10 minutes)

1. **Accroche.** « Bonjour »

## Romeo · premières visites (20)

### A. Visites d'aujourd'hui, mercredi 09/12 · message CE MATIN par Emefa
**1. AMIS GOURMAND**
- Type : Boulangerie-pâtisserie · Quartier : Tokoin · Bd. Jean Paul II, en face de Yandalux Solaire, Tokoin Wuiti
- Téléphone : +228 22 41 86 00
- Pourquoi lui : priorité A.
- Accroche : Vos gâteaux livrés.
- Numéro fixe, pas de WhatsApp : Emefa appelle.
**2. Ablo Zozo**
- Type : Fast-food · Quartier : Tokoin · Vakpossito, Maritime
- Téléphone : +228 91 22 83 96
- Message (Emefa) : [Ouvrir WhatsApp, message prêt](https://wa.me/22891228396?text=Bonjour)

### B. Visites de jeudi 10/12 · message AUJOURD'HUI par Emefa
**3. MAWU PE ASSI**
- Type : Maquis · Quartier : Tokoin · Attiégou
- Téléphone : +228 93 37 68 47

## Emefa · messages et relances

**Le travail d'Emefa aujourd'hui :**
1. Ce matin.

**Relances J+7 (visites du mercredi 02/12)** · à envoyer après le OK de Rachade

- **Le Divin Restaurant** (Restaurant, +228 79 47 37 57) · [Relance J+7, message prêt](https://wa.me/22879473757?text=Bonjour)
- **SAVEURS DU MONDE** (Boulangerie-pâtisserie, +228 22 22 96 97, fixe) · Emefa appelle.

Prochaines relances : jeudi 10/12.
`;

describe("liste du jour", () => {
  it("lit le jour dans le titre et dans les parties", () => {
    expect(listDay(LIST)).toBe("2026-12-09");
    expect(listDay("# liste de prospection du mardi 1er décembre 2026")).toBe("2026-12-01");
    expect(sectionDay("Visites de jeudi 10/12", "2026-12-09")).toBe("2026-12-10");
    expect(sectionDay("tournée du jeudi 26 nov., Bè", "2026-11-25")).toBe("2026-11-26");
    expect(sectionDay("Visites du lundi 04/01", "2026-12-30")).toBe("2027-01-04");
    expect(sectionDay("Rendez-vous de demain", "2026-11-30")).toBe("2026-12-01");
  });

  it("garde les visites et les relances du jour seulement", () => {
    const { day, visits } = parseDailyList(LIST);
    expect(day).toBe("2026-12-09");
    expect(visits.map((v) => [v.kind, v.name])).toEqual([
      ["VISIT", "AMIS GOURMAND"],
      ["VISIT", "Ablo Zozo"],
      ["FOLLOWUP", "Le Divin Restaurant"],
      ["FOLLOWUP", "SAVEURS DU MONDE"],
    ]);
    expect(visits[0]).toMatchObject({ category: "Boulangerie-pâtisserie", area: "Tokoin", phone: "+228 22 41 86 00", landline: true, whatsappUrl: null, reason: "priorité A.", agent: "Romeo" });
    expect(visits[1]).toMatchObject({ address: "Vakpossito, Maritime", whatsappUrl: "https://wa.me/22891228396?text=Bonjour", landline: false });
    expect(visits[2]).toMatchObject({ agent: "Emefa", category: "Restaurant", phone: "+228 79 47 37 57", note: "Relance J+7 (visites du mercredi 02/12)" });
    expect(visits[3]).toMatchObject({ landline: true, whatsappUrl: null });
  });

  it("refuse un texte sans jour", () => {
    expect(() => parseDailyList("rien")).toThrow(/Jour de la liste/);
    expect(parseDailyList("rien", "2026-12-09").visits).toEqual([]);
  });

  it("état : à faire, en retard, fait", () => {
    expect(visitState({ day: "2026-12-09", result: null }, "2026-12-09")).toBe("TODO");
    expect(visitState({ day: "2026-12-08", result: null }, "2026-12-09")).toBe("LATE");
    expect(visitState({ day: "2026-12-08", result: "NO" }, "2026-12-09")).toBe("DONE");
  });

  it("SQL d'import : INSERT OR IGNORE, apostrophes échappées", () => {
    const sql = importSql(parseDailyList(LIST.replace("Ablo Zozo", "Chez l'Ami")).visits, "liste-du-jour/2026-12-09.md", new Date("2026-12-09T07:22:00Z"));
    expect(sql).toHaveLength(4);
    expect(sql[0]).toMatch(/^INSERT OR IGNORE INTO "ProspectVisit"/);
    expect(sql[1]).toContain("'Chez l''Ami'");
    expect(sql[0]).toContain("'2026-12-09T07:22:00.000+00:00'");
  });
});

function fake() {
  const visits: Record<string, unknown>[] = [];
  const leads: Record<string, unknown>[] = [{ id: "sl1", name: "Old", phone: "+22891228396", status: "CONTACTED", note: null }];
  const prisma = {
    prospectVisit: {
      findMany: async ({ where }: { where: { day?: unknown } }) => (typeof where.day === "string" ? visits.filter((v) => v.day === where.day) : []),
      findUnique: async ({ where }: { where: { id: string } }) => visits.find((v) => v.id === where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `v${visits.length + 1}`, result: null, salesLeadId: null, ...data };
        visits.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(visits.find((v) => v.id === where.id)!, data),
    },
    salesLead: {
      findUnique: async ({ where }: { where: { id: string } }) => leads.find((l) => l.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { phone?: string; name?: string } }) => leads.find((l) => (where.phone ? l.phone === where.phone : l.name === where.name)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `sl${leads.length + 1}`, ...data };
        leads.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(leads.find((l) => l.id === where.id)!, data),
    },
  };
  const app = express();
  app.use(express.json());
  app.use(adminCrmRouter(prisma as unknown as PrismaClient));
  return { app, visits, leads };
}

describe("routes de la prospection du jour", () => {
  it("importe une seule fois, puis note les résultats et ouvre la fiche prospect", async () => {
    const { app, visits, leads } = fake();
    const first = await request(app).post("/crm/visits/import").send({ markdown: LIST });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ day: "2026-12-09", added: 4, skipped: 0 });
    const again = await request(app).post("/crm/visits/import").send({ markdown: LIST });
    expect(again.body).toEqual({ day: "2026-12-09", added: 0, skipped: 4 });

    // Ablo Zozo : même numéro qu'une fiche existante, qui avance à « rendez-vous ».
    const meeting = await request(app).patch("/crm/visits/v2").send({ result: "MEETING", resultNote: "installation lundi" });
    expect(meeting.status).toBe(200);
    expect(meeting.body).toMatchObject({ result: "MEETING", salesLeadId: "sl1", resultBy: "Direction" });
    expect(leads[0]).toMatchObject({ status: "MEETING", note: "Visite du 2026-12-09 : installation lundi" });

    // AMIS GOURMAND : intéressé, nouvelle fiche « visite effectuée » pour Romeo.
    await request(app).patch("/crm/visits/v1").send({ result: "INTERESTED" });
    expect(leads[1]).toMatchObject({ name: "AMIS GOURMAND", status: "VISITED", commercial: "Romeo", phone: "+22822418600", source: "Liste du jour" });

    // Pas intéressé : pas de fiche ; effacer le résultat.
    await request(app).patch("/crm/visits/v4").send({ result: "NO" });
    expect(leads).toHaveLength(2);
    const cleared = await request(app).patch("/crm/visits/v4").send({ result: null });
    expect(cleared.body).toMatchObject({ result: null, resultAt: null });
    expect(visits).toHaveLength(4);
  });

  it("refuse un résultat inconnu et un texte vide", async () => {
    const { app } = fake();
    expect((await request(app).post("/crm/visits/import").send({ markdown: "# rien du tout ici, pas de date" })).status).toBe(400);
    await request(app).post("/crm/visits/import").send({ markdown: LIST });
    expect((await request(app).patch("/crm/visits/v1").send({ result: "PEUT-ETRE" })).status).toBe(400);
    expect((await request(app).patch("/crm/visits/zz").send({ result: "NO" })).status).toBe(404);
  });
});

describe("position approchée", () => {
  const zones = [
    { name: "Bè (Bè-Kpota, Bè-Klikamé)", latitude: 6.14, longitude: 1.242 },
    { name: "Tokoin (Hôpital, Doumassessè, Forever)", latitude: 6.15, longitude: 1.217 },
    { name: "Kégué, Avédji", latitude: 6.19, longitude: 1.245 },
    { name: "Djidjolé, Atikoumé", latitude: 6.17, longitude: 1.196 },
  ];
  it("reconnaît le quartier dans l'adresse d'abord, puis dans le quartier de la liste", async () => {
    const { placeOf } = await import("./prospectVisits.js");
    expect(placeOf({ address: "Vakpossito, Maritime", area: "Tokoin" }, zones)?.zone).toBe("Kégué, Avédji");
    expect(placeOf({ address: "Bd. Jean Paul II, Tokoin Wuiti", area: "Tokoin" }, zones)?.zone).toMatch(/^Tokoin/);
    expect(placeOf({ address: "Be Kpota Agip", area: "Bè" }, zones)?.zone).toMatch(/^Bè/);
    expect(placeOf({ address: "Rue inconnue", area: "Djidjolé" }, zones)).toMatchObject({ latitude: 6.17, longitude: 1.196 });
    expect(placeOf({ address: "Rue inconnue", area: null }, zones)).toBeNull();
  });
});
