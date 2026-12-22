"use client";

import { TopBar } from "@/app/app/ui";
import ProWalletPanel from "@/components/wallet/ProWalletPanel";
import { merchantFetch } from "@/lib/merchant";

// Solde de la boutique (backend/PORTEFEUILLE.md §8, §10) : part des ventes payées avec le solde Zedeka des clients.
export default function MerchantWalletPage() {
  return (
    <div>
      <TopBar title="Solde Zedeka" />
      <div className="px-4 pb-6 pt-4">
        <ProWalletPanel fetcher={merchantFetch} />
      </div>
    </div>
  );
}
