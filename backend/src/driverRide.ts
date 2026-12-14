import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { normalizePhone } from "./customer.js";
import { HttpError } from "./routes/adminWrite.js";
import { RIDE_WITH_DRIVER, rideCode } from "./zed.js";

// Course enregistrée par le livreur lui-même (demande de Rachade, 14 déc. 2026) : un client l'arrête dans la rue
// ou l'appelle directement. Le livreur la note dans l'appli pour qu'elle compte (historique, prix, client).
// Une course peut avoir plusieurs arrêts : départ → arrêt 1 → arrêt 2 → … ; le dernier arrêt est la destination.

export const MAX_STOPS = 8;

export const driverRideInput = z.object({
  customerPhone: z.string().trim().min(1, "Numéro du client obligatoire"),
  customerName: z.string().trim().max(80).optional(),
  // Position du livreur au départ ; sans GPS, sa dernière position connue.
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  landmark: z.string().trim().max(120).optional(),
  stops: z
    .array(z.string().trim().min(2, "Écrivez chaque arrêt (2 lettres au moins)").max(120))
    .min(1, "Ajoutez au moins une destination")
    .max(MAX_STOPS, `${MAX_STOPS} arrêts au plus`),
  // Prix convenu avec le client (FCFA), facultatif.
  price: z.number().int().min(0).max(1_000_000).optional(),
  // Course déjà faite : enregistrée directement comme terminée.
  done: z.boolean().optional(),
});

export type DriverRideInput = z.infer<typeof driverRideInput>;

// Arrêts gardés en JSON dans ZedRide.stops ; lecture tolérante (ancienne course : rien).
export function parseStops(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

export async function recordDriverRide(prisma: PrismaClient, driverId: string, input: DriverRideInput, now = new Date()) {
  const phone = normalizePhone(input.customerPhone);
  if (!phone) throw new HttpError(400, "Numéro du client invalide : un numéro du Togo (8 chiffres)");
  const stops = input.stops.map((s) => s.trim()).filter(Boolean);
  if (!stops.length) throw new HttpError(400, "Ajoutez au moins une destination");

  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { name: true, status: true, active: true, lastLatitude: true, lastLongitude: true } });
  if (!driver || driver.status !== "APPROVED" || !driver.active) throw new HttpError(403, "Compte livreur non actif");

  const latitude = input.latitude ?? driver.lastLatitude;
  const longitude = input.longitude ?? driver.lastLongitude;
  if (latitude == null || longitude == null) throw new HttpError(400, "Activez la position du téléphone pour noter le départ");

  // Une seule course en cours à la fois (sauf si celle-ci est déjà terminée).
  if (!input.done) {
    const open = await prisma.zedRide.findFirst({ where: { driverId, status: { in: [...RIDE_WITH_DRIVER] } }, select: { code: true } });
    if (open) throw new HttpError(409, `Terminez d'abord la course ${open.code}`);
  }

  // Client retrouvé par son numéro, ou créé : il pourra s'inscrire plus tard avec ce numéro.
  const name = input.customerName?.trim() || null;
  const existing = await prisma.customer.findUnique({ where: { phone }, select: { id: true, name: true, deletedAt: true } });
  const customer =
    existing && !existing.deletedAt
      ? !existing.name && name
        ? await prisma.customer.update({ where: { id: existing.id }, data: { name }, select: { id: true } })
        : existing
      : await prisma.customer.create({ data: { phone, ...(name ? { name } : {}) }, select: { id: true } });

  const price = input.price && input.price > 0 ? input.price : null;
  let ride = null;
  for (let attempt = 0; !ride; attempt++) {
    try {
      ride = await prisma.zedRide.create({
        data: {
          code: rideCode(),
          customerId: customer.id,
          latitude,
          longitude,
          landmark: (input.landmark || "Départ noté par le livreur").slice(0, 120),
          destination: stops[stops.length - 1],
          stops: JSON.stringify(stops),
          mode: "CALL",
          quotedPrice: price,
          source: "DRIVER",
          createdBy: driver.name,
          driverId,
          acceptedAt: now,
          onboardAt: now,
          ...(input.done ? { status: "COMPLETED", completedAt: now, price } : { status: "ONBOARD" }),
        },
        select: { id: true, code: true, status: true },
      });
    } catch (e) {
      if (attempt >= 4 || (e as { code?: string }).code !== "P2002") throw e;
    }
  }
  return { ride, driverName: driver.name, stops };
}
