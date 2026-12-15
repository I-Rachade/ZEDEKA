"use client";

import { useEffect } from "react";
import { keepReceiptKeyFromLink } from "@/lib/api";

// Lien de suivi reçu sur WhatsApp (« /commande/CODE#k=… ») : la clé du reçu est gardée sur ce téléphone, comme après
// une commande dans l'appli, puis effacée de l'adresse. Placé en tête de la page : son effet passe avant ceux des
// cartes qui lisent la clé (détail, clôture, annulation, messagerie). Audit du 15 décembre 2026.
export default function ReceiptKeyFromLink({ code }: { code: string }) {
  useEffect(() => {
    keepReceiptKeyFromLink(code);
  }, [code]);
  return null;
}
