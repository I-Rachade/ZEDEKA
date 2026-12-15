import type { Order } from "@prisma/client";
import { receiptAllowed } from "./receipt.js";

// Accès au détail d'une commande (adresses, code de livraison, paiement, messagerie, actions de l'expéditeur) :
// le compte de la commande, sinon l'appareil qui a la clé du reçu. Audit du 15 décembre 2026 : une ancienne
// commande sans compte ni clé n'ouvre plus rien avec le seul code (le livreur et le restaurant le connaissent).
// Le suivi public minimal (GET /orders/:code) reste ouvert.
export function ownsOrder(o: Pick<Order, "customerId" | "receiptKeyHash">, customerId: string | null, key: string | undefined): boolean {
  if (!o.customerId && !o.receiptKeyHash) return false;
  return receiptAllowed(o, customerId, key);
}
