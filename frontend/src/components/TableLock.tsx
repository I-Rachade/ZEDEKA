"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

// Client qui a scanné le QR code d'une table : il reste sur le restaurant, en mode « sur place », pendant 4 h après
// le scan (28 décembre 2026). Les autres pages du site client le ramènent sur sa table ; le suivi de sa commande et
// les pages légales restent ouverts. Un nouveau scan (autre table) remplace la table retenue. Les espaces de l'équipe
// (restaurant, admin, livreur, marchand) ne sont jamais bloqués.

const KEY = "zedeka:table-lock";
export const TABLE_LOCK_MS = 4 * 60 * 60_000;

type Lock = { token: string; until: number };

function readLock(): Lock | null {
  try {
    const lock = JSON.parse(localStorage.getItem(KEY) ?? "null") as Lock | null;
    return lock && typeof lock.token === "string" && lock.until > Date.now() ? lock : null;
  } catch {
    return null;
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

// Posé sur la page de la table : retient la table pour 4 h (à chaque ouverture).
export function TableLockStart({ token }: { token: string }) {
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ token, until: Date.now() + TABLE_LOCK_MS } satisfies Lock));
    } catch {
      // Navigation privée sans stockage : pas de blocage.
    }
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
