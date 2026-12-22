"use client";

import { PageHeader } from "@/components/panel/ui";
import ProWalletPanel from "@/components/wallet/ProWalletPanel";
import { restaurantFetch } from "@/lib/restaurant";

// Solde du commerce (backend/PORTEFEUILLE.md §8, §10) : part des commandes payées avec le solde Zedeka des clients.
// Retrait par le gérant seulement, avec son code PIN ou son mot de passe.
export default function RestaurantWalletPage() {
  return (
    <div className="space-y-4">
      <PageHeader icon="wallet" title="Solde Zedeka" description="Votre part des commandes payées avec le solde Zedeka : prix payé moins la livraison et la commission. Elle devient retirable à la livraison." />
      <ProWalletPanel fetcher={restaurantFetch} secretLabel="Code PIN ou mot de passe du gérant" passwordAllowed />
    </div>
  );
}
