"use client";

import { useEffect, useState } from "react";
import { deliveryPrice, deliveryQuote, type ParcelPricing } from "./api";
import { distanceKm, type Position } from "./customer";

// Frais exacts de la livraison d'un restaurant pour ce client : distance entre sa position et le restaurant, sans zone.
// Aperçu immédiat en ligne droite, puis le prix de l'API, calculé comme à la commande (par la route).
// Sans position du client : « dès » la 1re tranche (from = true).
export function useDeliveryFee(
  slug: string,
  position: Position | null | undefined,
  restaurant: { latitude: number | null; longitude: number | null },
  pricing: ParcelPricing | null | undefined,
): { fee: number | null; from: boolean; km: number | null } {
  const lat = position?.latitude;
  const lng = position?.longitude;
  const [quote, setQuote] = useState<{ key: string; fee: number; km: number | null } | null>(null);
  const key = lat !== undefined && lng !== undefined ? `${slug}:${lat.toFixed(5)},${lng.toFixed(5)}` : null;
  useEffect(() => {
    if (lat === undefined || lng === undefined || !key) return;
    let current = true;
    deliveryQuote(slug, { latitude: lat, longitude: lng })
      .then((q) => current && q && setQuote({ key, fee: q.deliveryFee, km: q.distanceKm }))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [slug, lat, lng, key]);
  if (key && quote?.key === key) return { fee: quote.fee, from: false, km: quote.km };
  const km = position ? distanceKm(position, restaurant) : null;
  return { fee: pricing ? deliveryPrice(pricing, km) : null, from: km === null, km };
}
