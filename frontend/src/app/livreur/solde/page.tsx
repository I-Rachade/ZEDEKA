"use client";

import { TopBar } from "@/app/app/ui";
import ProWalletPanel from "@/components/wallet/ProWalletPanel";
import { driverFetch } from "@/lib/driver";

// Solde des gains du livreur indépendant (backend/PORTEFEUILLE.md §10) : retrait refusé tant que des espèces clients
// ne sont pas remises à Zedeka.
export default function DriverWalletPage() {
  return (
    <div>
      <TopBar title="Solde Zedeka" />
      <div className="px-4 py-4">
        <ProWalletPanel fetcher={driverFetch} />
      </div>
    </div>
  );
}
