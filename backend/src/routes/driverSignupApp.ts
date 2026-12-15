import type { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { acceptedVehicles, parseSignupRules, SIGNUP_VEHICLES } from "../driverSignup.js";
import { requestOtp, verifyOtp } from "../otp.js";
import { hashPin, newPinInput } from "../pin.js";
import { firstError, getSettings } from "../util.js";
import { HttpError } from "./adminWrite.js";
import { driverByPhone, otpKey } from "./driverApp.js";
import { normalizePhone } from "../customer.js";
import { type DriverConfig, sendError } from "./zedApp.js";

// Inscription d'un livreur indépendant (/api/livreur/signup), sans compte : numéro vérifié par code, nom, engin
// (parmi ceux acceptés dans les réglages), plaque pour une moto ou une voiture, PIN. Le livreur passe ensuite au
// bureau avec les pièces demandées pour son engin ; l'équipe vérifie, choisit commission ou abonnement et valide
// dans Livreurs. L'inscription Zed (moto-taxi) reste à part : /api/livreur/zed/signup.

// Défini ici : driverApp et zedApp s'importent l'un l'autre, une constante importée n'existe pas encore au chargement.
const phoneInput = z.string().transform((v, ctx) => {
  const phone = normalizePhone(v);
  if (!phone) {
    ctx.addIssue({ code: "custom", message: "Numéro togolais invalide (8 chiffres)" });
    return z.NEVER;
  }
  return phone;
});

const signupInput = z
  .object({
    phone: phoneInput,
    code: z.string().trim().regex(/^\d{6}$/, "Le code a 6 chiffres"),
    name: z.string().trim().min(3, "Indiquez votre nom et prénom").max(80),
    vehicle: z.enum(SIGNUP_VEHICLES, { error: "Choisissez votre engin" }),
    plate: z.string().trim().toUpperCase().max(20).optional(),
    pin: newPinInput,
    acceptTerms: z.literal(true, { error: "Acceptez les conditions des livreurs" }),
  })
  .refine((d) => d.vehicle === "VELO" || (d.plate ?? "").length >= 3, { message: "Indiquez la plaque de votre engin", path: ["plate"] });

export function driverSignupRoutes(router: Router, prisma: PrismaClient, config: DriverConfig) {
  // Engins proposés sur la page d'inscription, avec les pièces à présenter pour chacun.
  router.get("/signup/rules", async (_req, res) => {
    const s = await getSettings(prisma);
    res.json({ vehicles: acceptedVehicles(parseSignupRules(s.driverSignupRules)) });
  });

  router.post("/signup/otp", async (req, res) => {
    const parsed = z.object({ phone: phoneInput }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { phone } = parsed.data;
    if (await driverByPhone(prisma, phone)) {
      res.status(409).json({ error: "Ce numéro a déjà un compte. Connectez-vous.", login: true });
      return;
    }
    const result = await requestOtp(prisma, config, otpKey(phone), phone, "L'envoi des codes n'est pas encore disponible. Appelez Zedeka.");
    res.status(result.ok ? 200 : result.status).json(result.body);
  });

  router.post("/signup", async (req, res) => {
    const parsed = signupInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { phone, code, name, vehicle, pin } = parsed.data;
    const plate = vehicle === "VELO" ? null : (parsed.data.plate ?? null);
    try {
      const rule = parseSignupRules((await getSettings(prisma)).driverSignupRules)[vehicle];
      if (!rule.accepted) throw new HttpError(400, "Cet engin n'est pas accepté pour le moment");
      if (await driverByPhone(prisma, phone)) throw new HttpError(409, "Ce numéro a déjà un compte. Connectez-vous.");
      const checked = await verifyOtp(prisma, config, otpKey(phone), phone, code);
      if (!checked.ok) {
        res.status(checked.status).json(checked.body);
        return;
      }
      const now = new Date();
      const driver = await prisma.driver.create({
        data: {
          name,
          phone,
          plate,
          vehicle,
          employment: "FREELANCE",
          status: "PENDING",
          active: false,
          deliveries: true,
          signupDocuments: JSON.stringify(rule.documents),
          pinHash: await hashPin(pin),
          termsAcceptedAt: now,
        },
      });
      await config.notifier.staff("DRIVERS", {
        title: "Nouveau livreur indépendant",
        body: `${name} (${VEHICLE_NAME[vehicle]}) attend : vérifiez ses pièces au bureau, puis validez dans Livreurs.`,
        url: "/admin/livreurs",
        tag: `driver-signup-${driver.id}`,
      });
      res.status(201).json({ application: { name, status: "PENDING", createdAt: driver.createdAt, documents: rule.documents } });
    } catch (e) {
      sendError(res, e);
    }
  });
}

const VEHICLE_NAME: Record<(typeof SIGNUP_VEHICLES)[number], string> = { MOTO: "moto", VELO: "vélo", VOITURE: "voiture" };
