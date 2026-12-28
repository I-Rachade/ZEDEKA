"use client";

import { CallsScreen } from "@/components/DirectCalls";
import { driverFetch } from "@/lib/driver";

// Onglet « Appels » du livreur : « Appeler Zedeka » et, pour un salarié, ses collègues salariés en service.
export default function DriverCallsPage() {
  return <CallsScreen fetcher={driverFetch} colleaguesNote="On appelle un collègue seulement quand il est en service." />;
}
