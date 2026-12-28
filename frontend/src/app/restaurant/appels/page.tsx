"use client";

import { CallsScreen } from "@/components/DirectCalls";
import { restaurantFetch } from "@/lib/restaurant";

// « Appeler Zedeka » pour le restaurant ou la boutique ; quand l'équipe appelle, tous les comptes sonnent.
export default function RestaurantCallsPage() {
  return (
    <CallsScreen
      fetcher={restaurantFetch}
      note="Sonne chez l'équipe de répartition connectée : le premier qui décroche vous répond. Quand l'équipe vous appelle, tous les comptes du commerce sonnent ; le premier qui décroche prend l'appel."
    />
  );
}
