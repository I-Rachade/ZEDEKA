"use client";

import { CallsScreen } from "@/components/DirectCalls";
import { restaurantFetch } from "@/lib/restaurant";

// « Appeler Zedeka » pour le restaurant ou la boutique ; quand l'équipe appelle, tous les comptes sonnent.
// Collègues (30/12/2026) : le gérant, « la caisse » (toutes les caissières) et chaque membre de l'équipe ; l'appel ne
// sonne que chez la personne appelée. Marche aussi sur le serveur local, par le Wi-Fi du restaurant.
export default function RestaurantCallsPage() {
  return (
    <CallsScreen
      fetcher={restaurantFetch}
      note="Sonne chez l'équipe de répartition connectée : le premier qui décroche vous répond. Quand l'équipe vous appelle, tous les comptes du commerce sonnent ; le premier qui décroche prend l'appel."
      colleaguesTitle="Mon équipe"
      colleaguesNote="Appel par Internet ou par le Wi-Fi du restaurant : il ne sonne que chez la personne appelée. « Caisse » sonne chez toutes les caissières."
    />
  );
}
