import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

// Jeton signé HMAC : "<base64url(JSON { r: rôle, s: sujet, e: expiration })>.<signature>".
// Le rôle « admin » couvre le compte unique du directeur des opérations,
// le rôle « restaurant » un compte de restaurant (sujet = id du restaurant),
// le rôle « rental » un compte de loueur de véhicules (sujet = id du loueur),
// le rôle « customer » un client de l'application (sujet = id du client), avec une durée plus longue,
// le rôle « driver » un livreur validé (sujet = id du livreur), avec la même durée.

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
export const CUSTOMER_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// « office » : membre du bureau connecté par l'appli Zedeka Équipe (src/teamOffice.ts), hors de Cloudflare Access.
// Ce jeton n'ouvre que Qui fait quoi, les messages et les appels : l'API admin exige le rôle « admin ».
export type Role = "admin" | "restaurant" | "customer" | "driver" | "office";
// Session d'un restaurant prolongée tant que son écran reste ouvert : au plus 30 jours après la connexion pour un
// membre de l'équipe (caisse, cuisine), 7 jours pour le gérant (son compte ouvre le portefeuille et l'équipe).
export const RENEWED_SESSION_MAX_MS = 30 * 24 * 60 * 60 * 1000;
export const OWNER_SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
// m : membre de l'équipe d'un restaurant (caissière, manageuse) ; absent pour le gérant.
// l : heure de la vraie connexion, pour un jeton prolongé (renewToken) ; absent sur le jeton de départ.
type Claims = { r: Role; s: string; e: number; m?: string; l?: number };

function sign(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function checkPassword(candidate: string, expected: string): boolean {
  return expected.length > 0 && safeEqual(candidate, expected);
}

export function issueToken(secret: string, now = Date.now(), role: Role = "admin", subject = "admin", ttlMs = TOKEN_TTL_MS, member?: string): string {
  const claims: Claims = { r: role, s: subject, e: now + ttlMs, ...(member ? { m: member } : {}) };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

export function readToken(token: string, secret: string, now = Date.now()): Claims | null {
  const [body, signature] = token.split(".");
  if (!body || !signature || !secret) return null;
  if (!safeEqual(signature, sign(body, secret))) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as Claims;
    return claims.e > now ? claims : null;
  } catch {
    return null;
  }
}

// Heure de connexion d'un jeton partenaire (durée standard), pour « se déconnecter partout ». Un jeton prolongé
// garde l'heure de sa vraie connexion : le prolonger ne le fait pas échapper à une déconnexion demandée entre-temps.
const loginTime = (claims: Claims) => claims.l ?? claims.e - TOKEN_TTL_MS;
export function tokenIssuedAt(req: HeadersOnly, secret: string): number | null {
  const claims = readToken(bearer(req), secret);
  return claims ? loginTime(claims) : null;
}

const sessionMax = (claims: Claims) => (claims.m ? RENEWED_SESSION_MAX_MS : OWNER_SESSION_MAX_MS);

// Heure à laquelle la session d'un restaurant se fermera quoi qu'il arrive (fin des prolongations), envoyée à l'écran
// pour qu'il prévienne la veille au lieu de couper en plein service ; null pour un jeton refusé ou d'un autre rôle.
export function sessionEndsAt(token: string, secret: string, now = Date.now()): number | null {
  const claims = readToken(token, secret, now);
  return claims?.r === "restaurant" ? loginTime(claims) + sessionMax(claims) : null;
}

// Jeton neuf pour une session de restaurant encore valable, passé la moitié de sa durée ; null s'il n'y a rien à
// prolonger (trop tôt, jeton refusé ou d'un autre rôle, ou connexion trop ancienne). À n'appeler qu'après les
// contrôles du compte. Seuls les champs connus sont repris : rien d'autre ne passe d'un jeton à l'autre.
export function renewToken(token: string, secret: string, now = Date.now()): string | null {
  const claims = readToken(token, secret, now);
  if (claims?.r !== "restaurant" || claims.e - now > TOKEN_TTL_MS / 2) return null;
  const login = loginTime(claims);
  const e = Math.min(now + TOKEN_TTL_MS, login + sessionMax(claims));
  if (e <= claims.e) return null;
  const next: Claims = { r: "restaurant", s: claims.s, e, ...(claims.m ? { m: claims.m } : {}), l: login };
  const body = Buffer.from(JSON.stringify(next)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

// Jeton de client ou de livreur (durée longue) émis avant `validFrom` : refusé.
export function revokedLongToken(req: HeadersOnly, secret: string, validFrom: Date | null): boolean {
  if (!validFrom) return false;
  const claims = readToken(bearer(req), secret);
  return !claims || claims.e - CUSTOMER_TOKEN_TTL_MS < validFrom.getTime();
}

export function verifyToken(token: string, secret: string, now = Date.now()): boolean {
  return readToken(token, secret, now)?.r === "admin";
}

// Seuls les en-têtes sont lus : marche avec une requête Express comme avec un simple objet (Hono, src/front.ts).
export type HeadersOnly = { headers: { authorization?: string } };

export function bearer(req: HeadersOnly): string {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

export function requireAdmin(secret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!verifyToken(bearer(req), secret)) {
      res.status(401).json({ error: "Connexion requise" });
      return;
    }
    next();
  };
}

// Exige un jeton du rôle donné et place son sujet dans res.locals[key].
function requireRole(role: Role, key: string, secret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const claims = readToken(bearer(req), secret);
    if (claims?.r !== role) {
      res.status(401).json({ error: "Connexion requise" });
      return;
    }
    res.locals[key] = claims.s;
    if (role === "restaurant") res.locals.restaurantMemberId = claims.m ?? null;
    next();
  };
}

export const requireRestaurant = (secret: string) => requireRole("restaurant", "restaurantId", secret);
export const requireCustomer = (secret: string) => requireRole("customer", "customerId", secret);
export const requireDriver = (secret: string) => requireRole("driver", "driverId", secret);

// Client connecté facultatif (commande possible sans compte) : id du client ou null.
export function customerFromRequest(req: HeadersOnly, secret: string): string | null {
  const claims = readToken(bearer(req), secret);
  return claims?.r === "customer" ? claims.s : null;
}
