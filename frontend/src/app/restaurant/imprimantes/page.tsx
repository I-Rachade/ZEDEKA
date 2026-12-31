"use client";

import PrinterSettings from "@/components/printing/PrinterSettings";
import { PageHeader } from "@/components/panel/ui";
import { useT } from "@/lib/i18n/client";

// Imprimantes de tickets de cette tablette ou de ce téléphone : cuisine (ticket automatique) et reçus.
export default function RestaurantPrintersPage() {
  const t = useT();
  return (
    <div>
      <PageHeader icon="print" title={t("Imprimantes")} description={t("Tickets cuisine et bons de commande sur une imprimante Wi-Fi, Ethernet, Bluetooth ou USB.")} />
      <PrinterSettings app="restaurant" roles={["cuisine", "recu"]} auto />
    </div>
  );
}
