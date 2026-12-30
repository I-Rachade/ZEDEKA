"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

// Client qui a scanné le QR code d'une table : il reste sur le restaurant, en mode « sur place », jusqu'à ce que
// l'addition soit réglée, au plus 1 h après le scan ou son dernier retour sur la table (règle du 28 décembre 2026,
// avant : 4 h). Les autres pages du site client le ramènent sur sa table ; le suivi de sa commande et les pages
// légales restent ouverts. Un nouveau scan (autre table) remplace la table retenue. Les espaces de l'équipe (restaurant, admin, livreur, marchand) ne
// sont jamais bloqués. L'addition est réglée quand l'équipe marque « Fait » la demande d'addition ou encaisse les
// commandes de la table (billPaidAt de GET /api/tables/:token, src/tableSession.ts côté API).

const KEY = "zedeka:table-lock";
export const TABLE_LOCK_MS = 60 * 60_000;
const CHECK_MS = 20_000;

type Lock = { token: string; since: number; until: number };

function readLock(): Lock | null {
  try {
    const lock = JSON.parse(localStorage.getItem(KEY) ?? "null") as Lock | null;
    return lock && typeof lock.token === "string" && typeof lock.since === "number" && lock.until > Date.now() ? lock : null;
  } catch {
    return null;
  }
}

function endLock() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}

// Pages qu'un client à table peut ouvrir : sa table (carte et caisse), le suivi de sa commande, les pages légales.
// Comparaison par premier segment du chemin (pas d'expression régulière).
const FREE = new Set(["commande", "suivi", "conditions", "confidentialite", "cookies", "mentions-legales", "remboursement", "suppression-donnees"]);
const STAFF = new Set(["restaurant", "admin", "livreur", "marchand", "ecran", "ecran-technique", "terrain", "borne", "avis"]);

export function tableLockTarget(pathname: string, lock: Lock | null): string | null {
  const [, first = "", second = ""] = pathname.split("/");
  if (!lock || STAFF.has(first) || FREE.has(first)) return null;
  // Sa table, ou une autre table scannée : c'est elle qui compte (TableLockStart la retient).
  if (first === "t" && second) return null;
  return `/t/${lock.token}`;
}

// Posé sur la page de la table : ouvre la session au scan. Chaque retour sur la même table la prolonge d'une heure
// (l'heure de début reste celle du scan). Puis surveille l'addition : réglée après le scan, la session finit.
export function TableLockStart({ token }: { token: string }) {
  useEffect(() => {
    let since = Date.now();
    try {
      const current = readLock();
      // nosemgrep: node_timing_attack -- jeton de table public (lu dans l'adresse du QR code), comparé dans le navigateur ; aucun secret.
      if (current?.token === token) since = current.since;
      localStorage.setItem(KEY, JSON.stringify({ token, since, until: Date.now() + TABLE_LOCK_MS } satisfies Lock));
    } catch {
      // Navigation privée sans stockage : pas de blocage.
      return;
    }
    const check = async () => {
      // nosemgrep: node_timing_attack -- jeton de table public (lu dans l'adresse du QR code), comparé dans le navigateur ; aucun secret.
      if (readLock()?.token !== token) return;
      try {
        const res = await fetch(`/api/tables/${encodeURIComponent(token)}`, { cache: "no-store" });
        const body = res.ok ? ((await res.json()) as { billPaidAt?: string | null }) : null;
        if (body?.billPaidAt && new Date(body.billPaidAt).getTime() >= since) endLock();
      } catch {
        // Hors ligne : on réessaie au prochain tour.
      }
    };
    void check();
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, [token]);
  return null;
}

// Dans le cadre du site : ramène le client à sa table s'il essaie d'ouvrir une autre page (accueil, recherche…).
export default function TableLock() {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    const target = tableLockTarget(pathname, readLock());
    if (target) router.replace(target);
  }, [pathname, router]);
  return null;
}
