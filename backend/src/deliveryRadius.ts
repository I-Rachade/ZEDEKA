import { z } from "zod";
import { distanceKm, type Point } from "./delivery.js";

// Rayon de livraison d'un livreur, en km autour de sa position du moment.
// - Indépendant : il le choisit lui-même dans son application (Profil > Rayon de livraison).
// - Salarié de Zedeka : l'équipe le règle dans l'admin (directeur, adjoint, managerin, dispatcheur).
// Vide : pas de limite personnelle ; seule la limite générale au point de retrait s'applique (MAX_PICKUP_KM).
// L'attribution automatique ne propose une course que si le retrait et l'adresse de livraison (quand elle est
// connue) sont dans le rayon. Sans position récente, on ne peut pas vérifier : la course ne lui est pas proposée.
// L'équipe peut toujours lui attribuer une course à la main (la carte de répartition signale « hors rayon »).

// Au-delà, un livreur n'est pas proposé, même s'il est le seul en ligne (limite générale au retrait).
export const MAX_PICKUP_KM = 15;
export const MIN_RADIUS_KM = 1;
// Un rayon plus grand ne changerait rien : la limite générale au retrait est de 15 km.
export const MAX_RADIUS_KM = MAX_PICKUP_KM;

const RADIUS_ERROR = `Rayon de livraison : de ${MIN_RADIUS_KM} à ${MAX_RADIUS_KM} km, ou sans limite`;
export const radiusInput = z.number({ error: RADIUS_ERROR }).int(RADIUS_ERROR).min(MIN_RADIUS_KM, RADIUS_ERROR).max(MAX_RADIUS_KM, RADIUS_ERROR).nullable();

type Located = { deliveryRadiusKm?: number | null };

// Le livreur (à la position `at`) peut-il prendre une course qui part de `pickup` et va à `drop` ?
export function withinRadius(d: Located, at: Point, pickup: Point, drop: Point | null): boolean {
  if (distanceKm(pickup, at) > MAX_PICKUP_KM) return false;
  const r = d.deliveryRadiusKm;
  if (r == null) return true;
  return distanceKm(pickup, at) <= r && (!drop || distanceKm(drop, at) <= r);
}
