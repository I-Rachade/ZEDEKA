"use client";

import Link from "next/link";
import PrinterSettings from "@/components/printing/PrinterSettings";
import { useT } from "@/lib/i18n/client";

// Imprimante de la borne : chaque client repart avec un ticket (numéro d'appel, commande, montant à payer).
// Ouverte depuis l'écran de réglage de la borne (/borne?changer), réservé à l'équipe du restaurant.
export default function KioskPrinterPage() {
  const t = useT();
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-6">
      <h1 className="text-2xl font-bold">{t("Imprimante de la borne")}</h1>
      <p className="text-stone-600">{t("Chaque client repart avec un ticket : son numéro d'appel, sa commande et le montant à payer au comptoir.")}</p>
      <PrinterSettings app="borne" roles={["recu"]} />
      <Link href="/borne" className="inline-block rounded-2xl bg-emerald-600 px-6 py-4 text-lg font-semibold text-white">
        {t("Retour à la borne")}
      </Link>
    </div>
  );
}
