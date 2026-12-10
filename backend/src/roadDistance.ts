// Distance par la route pour le prix des livraisons (repas, colis). Le prix suit la grille par tranches
// (500 / 1 000 / 1 500 F) : à Lomé, la route est souvent plus longue que la ligne droite (lagune, sens uniques),
// donc la tranche se choisit sur le trajet réel. Même serveur d'itinéraires que l'écran « Naviguer » des livreurs.
// Sans serveur configuré (tests, développement), ou s'il ne répond pas à temps, on garde la ligne droite :
// une commande ne doit jamais échouer faute d'itinéraire.
import { distanceKm, type Point } from "./delivery.js";
import {
  fetchRoute,
  fetchTableMeters,
  MAX_ROUTE_KM,
  validPoint,
  type RouteFetcher,
} from "./routing.js";

export type RoadRouting = {
  routingUrl?: string;
  routeFetcher?: RouteFetcher;
  timeoutMs?: number;
};

let routing: RoadRouting | null = null;

// Appelé par createApp : actif seulement si un serveur d'itinéraires est configuré (ROUTING_URL ou OSRM).
export function configureRoadDistance(config: RoadRouting | null) {
  routing =
    config && (config.routingUrl || config.routeFetcher) ? config : null;
}

// Attente maximale d'un itinéraire pendant une commande : au-delà, la ligne droite.
const PRICE_TIMEOUT_MS = 8_000;

const straight = (a: Point, b: Point) => Math.round(distanceKm(a, b) * 10) / 10;

// Distance en km (arrondie à 0,1) : par la route si possible, sinon à vol d'oiseau. La route n'est jamais
// comptée plus courte que la ligne droite (point mal placé, réponse incohérente).
export async function roadKm(a: Point, b: Point): Promise<number> {
  const line = straight(a, b);
  if (
    !routing ||
    !validPoint(a) ||
    !validPoint(b) ||
    line > MAX_ROUTE_KM ||
    line === 0
  )
    return line;
  const timeoutMs = Math.min(
    routing.timeoutMs ?? PRICE_TIMEOUT_MS,
    PRICE_TIMEOUT_MS,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const route = await Promise.race([
      fetchRoute(a, b, {
        baseUrl: routing.routingUrl,
        fetcher: routing.routeFetcher,
        timeoutMs,
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    if (!route) return line;
    return Math.max(line, Math.round(route.distanceM / 100) / 10);
  } catch (e) {
    console.error("prix : itinéraire indisponible, ligne droite", e);
    return line;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type MaybePoint =
  { latitude: number | null; longitude: number | null } | null | undefined;
const pointOf = (p: MaybePoint): Point | null =>
  p && p.latitude !== null && p.longitude !== null
    ? { latitude: p.latitude, longitude: p.longitude }
    : null;

// Repas : comme foodDistanceKm (position inconnue remplacée par le centre de sa zone), mais par la route.
export async function foodRoadKm(
  client: { point: MaybePoint; zone?: MaybePoint },
  restaurant: { point: MaybePoint; zone?: MaybePoint },
): Promise<number | null> {
  const a = pointOf(client.point) ?? pointOf(client.zone);
  const b = pointOf(restaurant.point) ?? pointOf(restaurant.zone);
  if (!a || !b) return null;
  return roadKm(b, a);
}

// Colis : du retrait à la livraison, par la route, si les deux positions sont connues.
export async function parcelRoadKm(
  pickup: MaybePoint,
  drop: MaybePoint,
): Promise<number | null> {
  const a = pointOf(pickup);
  const b = pointOf(drop);
  if (!a || !b) return null;
  return roadKm(a, b);
}

// Liste des restaurants : distance par la route du client vers chacun, en un seul appel, comme à la commande
// (jamais plus courte que la ligne droite). Attente courte pour ne pas ralentir l'accueil : au-delà, la ligne
// droite. Point inconnu d'un côté : null.
const LIST_TIMEOUT_MS = 3_000;
export async function roadKmFrom(client: Point, points: (Point | null)[]): Promise<(number | null)[]> {
  const lines = points.map((p) => (p ? straight(client, p) : null));
  const asked = points.map((p, i) => ({ p, i })).filter((x): x is { p: Point; i: number } => !!x.p && validPoint(x.p) && lines[x.i]! > 0 && lines[x.i]! <= MAX_ROUTE_KM);
  if (!routing || !validPoint(client) || !asked.length) return lines;
  const timeoutMs = Math.min(routing.timeoutMs ?? LIST_TIMEOUT_MS, LIST_TIMEOUT_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const meters = await Promise.race([
      fetchTableMeters(client, asked.map((x) => x.p), { baseUrl: routing.routingUrl, fetcher: routing.routeFetcher, timeoutMs }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    if (!meters) return lines;
    const out = [...lines];
    asked.forEach((x, j) => {
      const m = meters[j];
      if (m !== null && m !== undefined) out[x.i] = Math.max(lines[x.i]!, Math.round(m / 100) / 10);
    });
    return out;
  } catch (e) {
    console.error("liste : distances par la route indisponibles, ligne droite", e);
    return lines;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
