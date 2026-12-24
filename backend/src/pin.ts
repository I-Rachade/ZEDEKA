import bcrypt from "bcryptjs";
import { z } from "zod";

// Code PIN des clients, des livreurs et des gérants : 4 chiffres, haché avec bcrypt. 5 essais faux par série, puis
// un blocage qui grandit (revue du 24 décembre 2026 : 15 min fixes laissaient ~5 % de chances par jour de deviner
// un PIN) : 15 min, puis 1 h, puis 24 h, puis jusqu'au code SMS (ou e-mail) de « Code PIN oublié ». Les essais faux
// sont cumulés (pinFailTotal) et remis à zéro seulement par une connexion réussie ou un code vérifié.
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_STEPS_MS = [15 * 60_000, 60 * 60_000, 24 * 60 * 60_000];
export const PIN_LOCK_MS = PIN_LOCK_STEPS_MS[0];
// Blocage sans fin : levé seulement par un code SMS ou e-mail vérifié, ou un nouveau PIN donné par l'équipe.
export const PIN_HARD_LOCK = new Date("9999-12-31T00:00:00.000Z");
// Le titulaire est prévenu (SMS) tous les PIN_ALERT_EVERY essais faux cumulés : 10, puis 20.
export const PIN_ALERT_EVERY = 10;
// Après un code SMS ou e-mail vérifié, temps laissé pour choisir le nouveau PIN.
export const PIN_RESET_WINDOW_MS = 15 * 60 * 1000;

// Trop faciles à deviner : 4 chiffres identiques, suites (1234, 4321), 1212, 1122.
export function isWeakPin(pin: string): boolean {
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((v, i) => v - d[i]);
  if (steps.every((s) => s === 0) || steps.every((s) => s === 1) || steps.every((s) => s === -1)) return true;
  if (pin[0] === pin[2] && pin[1] === pin[3]) return true;
  if (pin[0] === pin[1] && pin[2] === pin[3]) return true;
  return false;
}

export const hashPin = (pin: string) => bcrypt.hash(pin, 10);
export const checkPin = (pin: string, hash: string) => bcrypt.compare(pin, hash);

// PIN choisi (inscription, changement) : 4 chiffres, pas trop facile.
export const newPinInput = z
  .string()
  .regex(/^\d{4}$/, "Le code PIN a 4 chiffres")
  .refine((pin) => !isWeakPin(pin), "Code PIN trop facile à deviner. Évitez 1234, 0000 ou 1212.");

// Champs du PIN jamais renvoyés par l'API (fiches livreurs de l'admin).
export function withoutPin<T extends { pinHash?: unknown; pinAttempts?: unknown; pinLockedUntil?: unknown; pinResetUntil?: unknown; pinFailTotal?: unknown }>(row: T) {
  const { pinHash, pinAttempts: _a, pinLockedUntil: _l, pinResetUntil: _r, pinFailTotal: _f, ...rest } = row;
  return { ...rest, hasPin: !!pinHash };
}

// Fin du blocage après `failTotal` essais faux cumulés : 1re série de 5 → 15 min, 2e → 1 h, 3e → 24 h, ensuite
// jusqu'au code SMS.
export function pinLockUntil(failTotal: number, now = Date.now()): Date {
  const step = Math.max(1, Math.ceil(failTotal / PIN_MAX_ATTEMPTS));
  return step > PIN_LOCK_STEPS_MS.length ? PIN_HARD_LOCK : new Date(now + PIN_LOCK_STEPS_MS[step - 1]);
}
export const isHardLock = (until: Date | null | undefined) => !!until && until.getTime() >= PIN_HARD_LOCK.getTime();

// Ligne du titulaire (client, livreur, commerce) et les deux écritures utilisées sur sa table.
export type PinState = { pinAttempts: number; pinLockedUntil: Date | null; pinFailTotal?: number | null };
export type PinTable = {
  update(args: { where: { id: string }; data: object; select?: object }): Promise<unknown>;
  updateMany(args: { where: object; data: object }): Promise<unknown>;
};
export type PinCheck = { ok: true } | { ok: false; locked: false } | { ok: false; locked: true; minutes: number; untilCode: boolean };

const PIN_SELECT = { pinAttempts: true, pinLockedUntil: true, pinFailTotal: true } as const;
// Remise à zéro après une connexion réussie ou un code SMS/e-mail vérifié.
export const PIN_CLEAR = { pinAttempts: 0, pinLockedUntil: null, pinFailTotal: 0 } as const;

// Vérifie un PIN (ou un mot de passe, pour le retrait d'un gérant) avec le compteur du compte. L'essai est réservé
// AVANT la comparaison, par la base (increment) : des essais envoyés en même temps comptent chacun, au plus
// PIN_MAX_ATTEMPTS comparaisons par série. `alert` est appelé tous les PIN_ALERT_EVERY essais faux cumulés.
export async function checkPinAttempt(
  table: PinTable,
  id: string,
  row: PinState,
  matches: () => Promise<boolean>,
  alert?: (failTotal: number) => Promise<unknown> | unknown,
): Promise<PinCheck> {
  const now = Date.now();
  const locked = (until: Date): PinCheck => ({ ok: false, locked: true, minutes: Math.max(1, Math.ceil((until.getTime() - now) / 60_000)), untilCode: isHardLock(until) });
  const lock = async (failTotal: number) => {
    const until = pinLockUntil(failTotal, now);
    await table.update({ where: { id }, data: { pinAttempts: 0, pinLockedUntil: until } });
    return locked(until);
  };
  if (row.pinLockedUntil && row.pinLockedUntil.getTime() > now) return locked(row.pinLockedUntil);
  // Blocage passé : nouvelle série de 5 (une seule requête remet la série à zéro ; le cumul reste).
  if (row.pinLockedUntil) await table.updateMany({ where: { id, pinLockedUntil: row.pinLockedUntil }, data: { pinAttempts: 0, pinLockedUntil: null } });
  const bumped = (await table.update({ where: { id }, data: { pinAttempts: { increment: 1 } }, select: PIN_SELECT })) as PinState;
  const attempts = bumped.pinAttempts;
  if (bumped.pinLockedUntil && bumped.pinLockedUntil.getTime() > now) return locked(bumped.pinLockedUntil);
  // Rafale au-delà de la série : bloqué sans comparer.
  if (attempts > PIN_MAX_ATTEMPTS) return lock(Math.max(bumped.pinFailTotal ?? 0, PIN_MAX_ATTEMPTS));
  if (await matches()) {
    await table.update({ where: { id }, data: PIN_CLEAR });
    return { ok: true };
  }
  const after = (await table.update({ where: { id }, data: { pinFailTotal: { increment: 1 } }, select: PIN_SELECT })) as PinState;
  const failTotal = after.pinFailTotal ?? 0;
  if (alert && failTotal > 0 && failTotal % PIN_ALERT_EVERY === 0) {
    await Promise.resolve()
      .then(() => alert(failTotal))
      .catch((e) => console.error("alerte PIN", e));
  }
  if (attempts >= PIN_MAX_ATTEMPTS) return lock(failTotal);
  return { ok: false, locked: false };
}

// Attente avant le prochain essai, en clair.
export const waitText = (minutes: number) => (minutes > 90 ? `${Math.ceil(minutes / 60)} h` : `${minutes} min`);

// SMS envoyé au titulaire après PIN_ALERT_EVERY essais faux : il sait que quelqu'un essaie son code.
export const pinAlertSms = (failTotal: number) =>
  `Zedeka : ${failTotal} essais de code PIN faux sur votre compte. Si ce n'est pas vous, choisissez « Code PIN oublié » pour changer de code, ou appelez Zedeka.`;

// Champs secrets d'un commerce, jamais renvoyés par l'API (mot de passe, PIN et sessions du gérant).
export const RESTAURANT_SECRETS = { ownerPasswordHash: true, sessionsValidFrom: true, pinHash: true, pinAttempts: true, pinLockedUntil: true, pinFailTotal: true } as const;
