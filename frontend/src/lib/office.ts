// Appli Zedeka Équipe, onglet Bureau (1er janvier 2027) : session du bureau hors de Cloudflare Access.
// Le jeton (rôle « office », API /api/bureau) n'ouvre que Qui fait quoi, les messages et les appels ; l'Admin complet
// garde sa propre connexion derrière Access.
import { API_URL } from "./api";
import { readStored, useStored, writeStored } from "./device";
import { tr } from "./i18n";
import type { TeamRole } from "./admin";

export type OfficeSession = { token: string; name: string; role: TeamRole };
const KEY = "zedeka.office.session";
export const getOfficeSession = () => readStored<OfficeSession>(KEY);
export const useOfficeSession = () => useStored<OfficeSession>(KEY);
export const officeLogout = () => writeStored(KEY, null);

export async function officeLogin(email: string, password: string) {
  const res = await fetch(`${API_URL}/api/bureau/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? tr("Connexion impossible"));
  writeStored(KEY, { token: body.token, name: body.name, role: body.role } satisfies OfficeSession);
}

export class OfficeAuthError extends Error {}

export async function officeFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_URL}/api/bureau${path}`, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${getOfficeSession()?.token ?? ""}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const error = typeof body?.error === "string" ? body.error : null;
  if (res.status === 401) {
    officeLogout();
    throw new OfficeAuthError(error ?? tr("Connexion requise"));
  }
  if (!res.ok) throw new Error(error ?? tr("Erreur {status}", { status: res.status }));
  return (body ?? {}) as T;
}

// Photo ou message vocal de la conversation, rendu en adresse locale.
export async function officeFile(path: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/api/bureau${path}`, { headers: { Authorization: `Bearer ${getOfficeSession()?.token ?? ""}` } });
    return res.ok ? URL.createObjectURL(await res.blob()) : null;
  } catch {
    return null;
  }
}
