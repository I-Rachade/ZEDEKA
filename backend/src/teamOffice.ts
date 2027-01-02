// Appli Zedeka Équipe, onglet « Bureau » (1er janvier 2027) : les membres du bureau y entrent avec l'adresse et le
// mot de passe de leur compte admin, sans passer par Cloudflare Access, qui garde l'Admin complet (/admin, /api/admin).
// Le jeton émis ici a le rôle « office » : il n'ouvre que le tableau « Qui fait quoi », la conversation de l'équipe
// et les appels dans l'appli. L'API admin le refuse (verifyToken exige le rôle « admin »), et Access la protège en plus.

import { Router, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { bearer, issueToken, readToken, tokenIssuedAt } from "./auth.js";
import { directCallLog, mountDirectCallRoutes } from "./directCall.js";
import type { Notifier } from "./notify.js";
import type { FileStore } from "./storage.js";
import { staffMay, type Staff } from "./team.js";
import { teamChatAdminRoutes } from "./teamChat.js";
import { teamBoardAdminRoutes } from "./teamPresence.js";
import type { CallConfig } from "./voiceCall.js";

// Sous cette longueur, la clé se devine hors ligne : la connexion Bureau est fermée (même règle que l'admin).
const MIN_SECRET = 32;
// Ce que le bureau ouvre dans l'appli Équipe, en plus de /login et /me.
const OFFICE_ROUTES = ["/equipe", "/calls"];
const officeRoute = (path: string) => OFFICE_ROUTES.some((r) => path === r || path.startsWith(`${r}/`));

export type TeamOfficeConfig = { secret: string; files: FileStore; notifier: Notifier; calls?: CallConfig };

export function teamOfficeRouter(prisma: PrismaClient, config: TeamOfficeConfig) {
  const router = Router();
  const secret = config.secret.length >= MIN_SECRET ? config.secret : "";

  router.post("/login", async (req, res) => {
    if (!secret) return void res.status(503).json({ error: "Connexion du bureau désactivée : secret du serveur trop faible" });
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!email || !password) return void res.status(400).json({ error: "Adresse et mot de passe requis" });
    const member = await prisma.teamMember.findUnique({ where: { email } });
    if (!member || !member.active || !(await bcrypt.compare(password, member.passwordHash))) {
      return void res.status(401).json({ error: "Adresse ou mot de passe incorrect" });
    }
    await prisma.teamMember.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } });
    res.json({ token: issueToken(secret, Date.now(), "office", member.id), name: member.name, role: member.role });
  });

  // Membre actif, jeton « office » ouvert après son dernier changement de mot de passe.
  router.use(async (req: Request, res: Response, next: NextFunction) => {
    const claims = secret ? readToken(bearer(req), secret) : null;
    if (claims?.r !== "office") return void res.status(401).json({ error: "Connexion requise" });
    const member = await prisma.teamMember.findUnique({ where: { id: claims.s }, select: { id: true, name: true, role: true, active: true, sessionsValidFrom: true } });
    const issued = tokenIssuedAt(req, secret) ?? 0;
    if (!member?.active || (member.sessionsValidFrom && issued < member.sessionsValidFrom.getTime())) {
      return void res.status(401).json({ error: "Compte désactivé ou supprimé" });
    }
    const staff: Staff = { id: member.id, name: member.name, role: member.role };
    if (req.path !== "/me" && (!officeRoute(req.path) || !staffMay(staff.role, req.method, req.path))) {
      return void res.status(403).json({ error: "Pas dans l'appli Équipe : ouvrez l'appli Admin" });
    }
    res.locals.staff = staff;
    next();
  });

  router.get("/me", (_req, res) => res.json(res.locals.staff));
  teamBoardAdminRoutes(router, prisma, secret);
  teamChatAdminRoutes(router, prisma, { files: config.files, notifier: config.notifier });
  mountDirectCallRoutes(router, prisma, config.notifier, config.calls ?? {}, (res) => ({ party: { kind: "TEAM" }, user: (res.locals.staff as Staff).id ?? "admin" }));
  router.get("/calls/log", async (req, res) => {
    res.json(await directCallLog(prisma, config.notifier, 100, typeof req.query.avec === "string" ? req.query.avec : null));
  });
  return router;
}
