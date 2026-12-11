import { type KioskInfo, type Restaurant } from "@/lib/api";
import { serverGet } from "@/lib/serverApi";

// Restaurant d'une borne de commande et sa carte (plats « sur place » compris) ; null si la borne est arrêtée.
export async function loadKiosk(token: string) {
  const kiosk = await serverGet<KioskInfo>(`/api/borne/${encodeURIComponent(token)}`);
  if (!kiosk) return null;
  const restaurant = await serverGet<Restaurant>(`/api/restaurants/${encodeURIComponent(kiosk.restaurant.slug)}?surPlace=1`);
  return restaurant ? { kiosk, restaurant } : null;
}
