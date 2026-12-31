"use client";

import { TopBar } from "@/app/app/ui";
import PrinterSettings from "@/components/printing/PrinterSettings";

// Imprimante des reçus de la caisse boutique, et tiroir-caisse branché dessus.
export default function MerchantPrintersPage() {
  return (
    <div>
      <TopBar title="Imprimantes" back="/marchand/plus" />
      <div className="px-4 pb-8 pt-4">
        <PrinterSettings app="marchand" roles={["recu"]} drawer />
      </div>
    </div>
  );
}
