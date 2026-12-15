import { z } from "zod";

// Inscription en libre-service des livreurs indépendants (livraison de repas et de colis), séparée de celle des
// conducteurs Zed (moto-taxi). Le back office choisit les engins acceptés et les pièces à présenter pour chacun
// (Réglages > « Inscription des livreurs », Settings.driverSignupRules). Décision de Rachade, 15 décembre 2026 :
// moto, vélo et voiture acceptés ; le permis est demandé pour la voiture.

export const SIGNUP_VEHICLES = ["MOTO", "VELO", "VOITURE"] as const;
export type SignupVehicle = (typeof SIGNUP_VEHICLES)[number];

export type VehicleRule = { accepted: boolean; documents: string[] };
export type SignupRules = Record<SignupVehicle, VehicleRule>;

export const DEFAULT_SIGNUP_RULES: SignupRules = {
  MOTO: { accepted: true, documents: ["Pièce d'identité"] },
  VELO: { accepted: true, documents: ["Pièce d'identité"] },
  VOITURE: { accepted: true, documents: ["Pièce d'identité", "Permis de conduire"] },
};

const documentsInput = z
  .array(z.string().trim().max(60))
  .max(10, "10 pièces au plus par engin")
  .transform((list) => [...new Set(list.filter(Boolean))]);

export const signupRulesInput = z
  .object({
    MOTO: z.object({ accepted: z.boolean(), documents: documentsInput }),
    VELO: z.object({ accepted: z.boolean(), documents: documentsInput }),
    VOITURE: z.object({ accepted: z.boolean(), documents: documentsInput }),
  })
  .refine((r) => SIGNUP_VEHICLES.some((v) => r[v].accepted), { message: "Acceptez au moins un engin" });

// Réglage enregistré (texte JSON) lu sans jamais casser l'inscription : valeur absente ou abîmée, règles par défaut.
export function parseSignupRules(raw: string | null | undefined): SignupRules {
  if (!raw) return DEFAULT_SIGNUP_RULES;
  try {
    const parsed = signupRulesInput.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_SIGNUP_RULES;
  } catch {
    return DEFAULT_SIGNUP_RULES;
  }
}

// Seuls les engins acceptés, dans l'ordre moto, vélo, voiture : ce que la page d'inscription propose.
export const acceptedVehicles = (rules: SignupRules) => SIGNUP_VEHICLES.filter((v) => rules[v].accepted).map((v) => ({ vehicle: v, documents: rules[v].documents }));

// Pièces notées sur la fiche du candidat au moment de l'inscription (Driver.signupDocuments).
export function parseDocuments(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}
