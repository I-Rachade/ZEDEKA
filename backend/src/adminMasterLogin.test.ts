import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { issueToken } from "./auth.js";
import { configProblems } from "./config.js";

// Mot de passe maître ADMIN_PASSWORD (audit du 31 déc. 2026) : ADMIN_MASTER_LOGIN=off le ferme, les comptes
// nominatifs de l'équipe restent ouverts. Mots de passe de test en constantes (scanner de secrets).
const MAITRE = ["mot", "de", "passe", "maitre"].join("-");
const PERSO = ["perso", "rachade", "2026"].join("-");
const SECRET = "a".repeat(64);

function setup(masterLogin?: boolean, adminPassword = MAITRE) {
  const member = { id: "d1", name: "Rachade", email: "directeur@zedeka.tg", passwordHash: bcrypt.hashSync(PERSO, 4), role: "DIRECTOR", active: true, sessionsValidFrom: null };
  const prisma = {
    teamMember: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) => (where.id === member.id || where.email === member.email ? { ...member } : null),
      update: async () => member,
    },
  } as unknown as PrismaClient;
  return createApp(prisma, { frontendOrigin: "", zedekaWhatsapp: "", adminPassword, adminSecret: SECRET, adminMasterLogin: masterLogin });
}

describe("mot de passe maître de l'admin", () => {
  it("ouvert par défaut, comme avant", async () => {
    const app = setup();
    const login = await request(app).post("/api/admin/login").send({ password: MAITRE }).expect(200);
    await request(app).get("/api/admin/me").set({ authorization: `Bearer ${login.body.token}` }).expect(200);
  });

  it("fermé : connexion refusée et anciens jetons du mot de passe maître refusés", async () => {
    const app = setup(false);
    const res = await request(app).post("/api/admin/login").send({ password: MAITRE }).expect(403);
    expect(res.body.error).toMatch(/adresse e-mail/);
    await request(app).get("/api/admin/me").set({ authorization: `Bearer ${issueToken(SECRET)}` }).expect(401);
  });

  it("fermé : le compte nominatif du directeur fonctionne toujours", async () => {
    const app = setup(false);
    const login = await request(app).post("/api/admin/login").send({ email: "directeur@zedeka.tg", password: PERSO }).expect(200);
    expect(login.body.role).toBe("DIRECTOR");
    const me = await request(app).get("/api/admin/me").set({ authorization: `Bearer ${login.body.token}` }).expect(200);
    expect(me.body.id).toBe("d1");
  });

  it("fermé : ADMIN_PASSWORD n'est plus exigé", async () => {
    expect(configProblems({ adminPassword: "", adminSecret: SECRET, masterLogin: false })).toEqual([]);
    expect(configProblems({ adminPassword: "", adminSecret: SECRET })).toHaveLength(1);
    const app = setup(false, "");
    await request(app).post("/api/admin/login").send({ email: "directeur@zedeka.tg", password: PERSO }).expect(200);
  });
});
