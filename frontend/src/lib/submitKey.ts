"use client";

import { useRef } from "react";
import { newClientKey } from "@/lib/outbox";

// Clé anti-doublon d'un écran de saisie (revue du 24 décembre 2026) : la même tant que le contenu envoyé ne change
// pas (second appui en 3G, nouvel essai après une réponse perdue : le serveur renvoie la commande déjà créée), une
// neuve dès qu'il change (vente ou envoi suivant sur un écran partagé). `reset` après un envoi réussi.
export function useSubmitKey() {
  const last = useRef<{ body: string; key: string } | null>(null);
  return {
    keyFor(body: unknown): string {
      const text = JSON.stringify(body);
      if (last.current?.body !== text) last.current = { body: text, key: newClientKey() };
      return last.current.key;
    },
    reset() {
      last.current = null;
    },
  };
}
