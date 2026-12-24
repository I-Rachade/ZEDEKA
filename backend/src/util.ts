import type { Response } from "express";
import type { Order, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { orderCode } from "./pricing.js";

export const phone = z.string().trim().regex(/^\+?[0-9 ]{8,15}$/, "Numéro de téléphone invalide");

export const emailInput = z.string().trim().toLowerCase().max(120).email("Adresse e-mail invalide");
// E-mail facultatif d'un formulaire : champ vide = pas d'e-mail.
export const optionalEmail = z.union([z.literal("").transform(() => null), emailInput, z.null()]);

// Lien d'image fourni par un partenaire : https uniquement (http seulement en local), jamais javascript:, data: ou autre.
export const webUrl = z
  .string()
  .trim()
  .max(500)
  .url("lien invalide")
  .refine((v) => /^https:\/\//i.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(v), "Le lien doit commencer par https://");

// Champ absent du formulaire (message posé par src/zodFr.ts).
export const MISSING_FIELD = "champ obligatoire";
export const EMPTY_BODY = "Demande vide : aucune donnée reçue";
export const isMissing = (issue: z.core.$ZodIssue) => issue.code === "invalid_type" && issue.message === MISSING_FIELD;

// Modification partielle (PATCH) : chaque champ devient facultatif et perd sa valeur par défaut. Avec zod 4,
// « .partial() » garde les valeurs par défaut : un champ absent serait remis à zéro (ex. jours de ramassage).
export function patchOf<S extends z.ZodObject>(schema: S) {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => {
      let inner = field as z.ZodType;
      while (inner instanceof z.ZodDefault || inner instanceof z.ZodPrefault) inner = inner.unwrap() as z.ZodType;
      return [key, inner.optional()];
    }),
  ) as { [K in keyof S["shape"]]: z.ZodOptional<S["shape"][K]> };
  return z.object(shape);
}

export function firstError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Données invalides";
  // Chemin vide : c'est la demande entière qui manque (corps absent ou illisible), pas un champ.
  if (isMissing(issue)) return issue.path.length ? `Champ manquant : ${issue.path.join(".")}` : EMPTY_BODY;
  return issue.path.length ? `${issue.path.join(".")} : ${issue.message}` : issue.message;
}

// Prisma P2002 = contrainte d'unicité, P2025 = enregistrement introuvable.
export function sendPrismaError(e: unknown, res: Response): boolean {
  const code = (e as { code?: string }).code;
  if (code === "P2002") res.status(409).json({ error: "Cette valeur existe déjà" });
  else if (code === "P2025") res.status(404).json({ error: "Introuvable" });
  else return false;
  return true;
}

// Une seule lecture dans le cas courant : un upsert coûte 3 requêtes D1 à chaque appel (lecture, contrôle, relecture),
// et presque toutes les pages en font un. La ligne n'est créée que sur une base neuve.
// findFirst et non findUnique : Prisma regroupe les findUnique lancés au même moment, même venant de requêtes
// différentes (le client Prisma est partagé), et sur Workers une requête qui attend la lecture d'une autre est
// annulée (« code had hung »).
export async function getSettings(prisma: PrismaClient) {
  return (await prisma.settings.findFirst({ where: { id: 1 } })) ?? prisma.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}

// Numéro WhatsApp de Zedeka au format wa.me (chiffres seuls, indicatif compris) : celui des réglages s'il est
// rempli, sinon la variable ZEDEKA_WHATSAPP. Modifiable par l'admin sans redéployer.
export async function zedekaWhatsapp(prisma: PrismaClient, fallback: string): Promise<string> {
  const s = await getSettings(prisma);
  return (s.zedekaWhatsapp ?? "").replace(/\D/g, "") || fallback.replace(/\D/g, "");
}

export class DuplicateOrderError extends Error {
  constructor() {
    super("Commande déjà reçue");
  }
}

// Clé anti-doublon d'un écran de saisie (caisse, livraison du restaurant, colis du marchand, commande de l'admin) :
// la même pour tous les essais d'un envoi (appui deux fois en 3G, réponse perdue). Même format que la commande en
// ligne (src/routes/public.ts) ; facultative pour les anciens écrans.
export const CLIENT_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

// Crée la commande une seule fois par clé (revue du 24 décembre 2026). Envoi déjà reçu de CE titulaire (`owner` :
// son restaurant, sa boutique…) : la commande existante est renvoyée, rien n'est recréé. La clé d'un autre
// titulaire ne révèle rien : refus. `create` n'est appelé que pour un nouvel envoi.
export async function createOrderOnceByKey(
  prisma: PrismaClient,
  clientKey: string | null | undefined,
  owner: Prisma.OrderWhereInput,
  create: () => Promise<Order>,
): Promise<{ order: Order; duplicate: boolean }> {
  const before = clientKey ? await prisma.order.findFirst({ where: { clientKey, ...owner } }) : null;
  if (before) return { order: before, duplicate: true };
  try {
    return { order: await create(), duplicate: false };
  } catch (e) {
    if (!(e instanceof DuplicateOrderError) || !clientKey) throw e;
    const again = await prisma.order.findFirst({ where: { clientKey, ...owner } });
    if (!again) throw new ClientKeyTakenError();
    return { order: again, duplicate: true };
  }
}

export class ClientKeyTakenError extends Error {
  readonly status = 409;
  constructor() {
    super("Envoi déjà reçu : rechargez la page");
  }
}

// Commission obligatoire (décision de Rachade du 22 décembre 2026) : chaque restaurant et chaque marchand paie au
// moins 5 % du prix des plats ou des articles, abonnés compris, sur toutes ses commandes (livraison, retrait, sur
// place, comptoir, live, boutique, colis contre-remboursement). Un taux réglé plus haut reste appliqué.
export const MIN_COMMISSION_RATE = 5;
export const minCommission = (subtotal: number) => Math.round((Math.max(0, subtotal) * MIN_COMMISSION_RATE) / 100);
// Taux appliqué pour un taux réglé (anciens commerces à 0 % compris).
export const effectiveCommissionRate = (rate: number | null | undefined) => Math.max(rate ?? 0, MIN_COMMISSION_RATE);

// Commission d'une commande d'un restaurant ou d'un marchand : jamais sous le minimum. Commande d'un particulier
// (colis sans marchand, course) : inchangée.
export function withMinCommission<T extends { restaurantId?: string | null; merchantId?: string | null; subtotal: number; commission?: number }>(data: T): T {
  if (!data.restaurantId && !data.merchantId) return data;
  return { ...data, commission: Math.max(data.commission ?? 0, minCommission(data.subtotal)) };
}

// Le code peut (très rarement) entrer en collision : on réessaie.
export async function createOrderWithCode(
  prisma: PrismaClient,
  input: Omit<Prisma.OrderUncheckedCreateInput, "code">,
) {
  const data = withMinCommission(input);
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.order.create({ data: { ...data, code: orderCode() } });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") {
        // Même envoi reçu deux fois en même temps (clé anti-doublon déjà prise) : ce n'est pas le code qui collisionne,
        // un nouvel essai échouerait encore. L'appelant renvoie la commande déjà créée.
        if (data.clientKey && (await prisma.order.findFirst({ where: { clientKey: data.clientKey }, select: { id: true } }))) throw new DuplicateOrderError();
        if (attempt < 4) continue;
      }
      throw e;
    }
  }
}
