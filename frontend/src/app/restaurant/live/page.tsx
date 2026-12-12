"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { LiveSalePanel } from "@/components/live/LiveSalePanel";
import { AuthError, restaurantFetch } from "@/lib/restaurant";

// Vente en live de l'espace commerce (restaurant ou boutique) : composant commun dans components/live.
export default function LivePage() {
  const router = useRouter();
  const onAuthError = useCallback(
    (e: unknown) => {
      if (!(e instanceof AuthError)) return false;
      router.replace("/restaurant/connexion");
      return true;
    },
    [router],
  );
  return <LiveSalePanel fetcher={restaurantFetch} onAuthError={onAuthError} />;
}
