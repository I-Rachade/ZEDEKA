"use client";

import { CallsScreen } from "@/components/DirectCalls";
import { merchantFetch } from "@/lib/merchant";

// « Appeler Zedeka » pour le marchand, et réponse aux appels de l'équipe.
export default function MerchantCallsPage() {
  return <CallsScreen fetcher={merchantFetch} note="Sonne chez l'équipe de répartition connectée : le premier qui décroche vous répond." />;
}
