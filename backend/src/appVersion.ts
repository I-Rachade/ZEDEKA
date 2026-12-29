import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

// Versions des applis Android (écrans validés le 28 décembre 2026). Les applis ouvrent le site en ligne : le site lit
// la version installée (plugin App de Capacitor, présent depuis la 1.0.0) et la dit ici à chaque ouverture. En
// retour, il apprend quel message de mise à jour montrer, choisi par l'équipe dans la page Versions des applis.

export const APPS = ["CLIENT", "DRIVER", "RESTAURANT", "MERCHANT", "ADMIN"] as const;
export type AppCode = (typeof APPS)[number];
export const LEVELS = ["IMPORTANT", "DISCRET", "AUCUN"] as const;
export type UpdateLevel = (typeof LEVELS)[number];

// Client : bandeau qu'on peut fermer. Applis de travail (livreur, restaurant, marchand, équipe) : fenêtre à chaque
// ouverture, car sans la dernière version les appels ne sonnent pas appli fermée.
export const DEFAULT_LEVELS: Record<AppCode, UpdateLevel> = { CLIENT: "DISCRET", DRIVER: "IMPORTANT", RESTAURANT: "IMPORTANT", MERCHANT: "IMPORTANT", ADMIN: "IMPORTANT" };

export const versionInput = z.object({
  deviceId: z.string().regex(/^[\w-]{8,64}$/, "Appareil invalide"),
  version: z.string().regex(/^\d{1,4}(\.\d{1,4}){0,3}$/, "Version invalide"),
  build: z.number().int().min(0).max(100_000_000),
  platform: z.enum(["android", "ios"]),
});
export type VersionInput = z.infer<typeof versionInput>;

export const levelInput = z.object({ app: z.enum(APPS), level: z.enum(LEVELS) });

export type Person = { id: string; name: string; phone: string | null };

export async function updateLevels(prisma: PrismaClient): Promise<Record<AppCode, UpdateLevel>> {
  const rows = await prisma.appUpdateLevel.findMany();
  const out = { ...DEFAULT_LEVELS };
  for (const r of rows) {
    if ((APPS as readonly string[]).includes(r.app) && (LEVELS as readonly string[]).includes(r.level)) out[r.app as AppCode] = r.level as UpdateLevel;
  }
  return out;
}

// Ouverture de l'appli : une ligne par appli et par téléphone, mise à jour à chaque fois (version, personne connectée).
export async function noteVersion(prisma: PrismaClient, app: AppCode, person: Person, input: VersionInput, now = new Date()) {
  const data = { personId: person.id, personName: person.name.slice(0, 120), phone: person.phone, version: input.version, build: input.build, platform: input.platform, lastSeenAt: now };
  await prisma.appInstall.upsert({
    where: { app_deviceId: { app, deviceId: input.deviceId } },
    create: { app, deviceId: input.deviceId, ...data, firstSeenAt: now },
    update: data,
  });
  return { level: (await updateLevels(prisma))[app] };
}

export async function setUpdateLevel(prisma: PrismaClient, app: AppCode, level: UpdateLevel) {
  await prisma.appUpdateLevel.upsert({ where: { app }, create: { app, level }, update: { level } });
  return updateLevels(prisma);
}

// Pour l'admin : les applis ouvertes ces 90 derniers jours, de la plus récente à la plus ancienne.
export const REPORT_DAYS = 90;
export async function versionReport(prisma: PrismaClient, now = new Date()) {
  const since = new Date(now.getTime() - REPORT_DAYS * 86_400_000);
  const rows = await prisma.appInstall.findMany({ where: { lastSeenAt: { gte: since } }, orderBy: { lastSeenAt: "desc" }, take: 5000 });
  return {
    levels: await updateLevels(prisma),
    days: REPORT_DAYS,
    installs: rows.map((r) => ({ app: r.app, personId: r.personId, name: r.personName, phone: r.phone, version: r.version, build: r.build, platform: r.platform, lastSeenAt: r.lastSeenAt.toISOString() })),
  };
}

// Route POST /app-version d'un espace : la personne connectée et sa version ; renvoie le message à montrer.
export function versionHandler(prisma: PrismaClient, app: AppCode, personOf: (res: import("express").Response) => Promise<Person | null>) {
  return async (req: import("express").Request, res: import("express").Response) => {
    const parsed = versionInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Version invalide" });
    const person = await personOf(res);
    if (!person) return void res.json({ level: (await updateLevels(prisma))[app] });
    res.json(await noteVersion(prisma, app, person, parsed.data));
  };
}
