// Recherche d'un lieu pour la carte : un lien Google Maps (ou des coordonnées) donne directement le point ;
// sinon un nom de lieu (quartier, rue, marché, pharmacie…) est cherché dans OpenStreetMap (Nominatim), au Togo,
// en privilégiant Lomé. Seul ce service est appelé, jamais une adresse choisie par le visiteur.
import { extractLink, followMapsLink, type LatLng, parseMapsLink } from "./mapsLink.js";
import { decodePlusCode } from "./plusCode.js";

export type Place = LatLng & { name: string; detail: string };
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

// Grand Lomé (ouest, nord, est, sud) : résultats proposés en premier, sans exclure le reste du pays.
const LOME_BOX = "0.95,6.35,1.45,6.05";

export const looksLikeLink = (q: string) => extractLink(q) !== null || parseMapsLink(q) !== null;

const asPlace = (point: LatLng, name: string): Place => ({ ...point, name, detail: `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` });

export async function searchPlaces(q: string, fetcher: Fetcher = fetch): Promise<Place[]> {
  const text = q.trim();
  if (looksLikeLink(text)) {
    const { point, name } = await followMapsLink(text, fetcher);
    if (point) return [asPlace(point, "Lien Google Maps")];
    // Lien sans coordonnées (fiche d'un lieu) : on cherche son nom sur la carte.
    return name ? searchByPlaceName(name, fetcher) : [];
  }
  // Plus code tapé ou collé (« 4635+X2 Lomé »).
  const code = decodePlusCode(text);
  if (code) return [asPlace(code, "Plus code")];
  return searchByName(text, fetcher);
}

// Nom venu d'un lien Google : souvent « Nom du lieu, rue, quartier, Lomé, Togo », inconnu tel quel d'OpenStreetMap.
// On essaie le texte entier, puis le nom seul, puis l'adresse sans le nom.
export async function searchByPlaceName(name: string, fetcher: Fetcher = fetch): Promise<Place[]> {
  const parts = name.split(",").map((s) => s.trim()).filter((s) => s && !/^togo$/i.test(s));
  const tries = [name, parts[0], parts.slice(1).join(", ")].filter((t, i, all): t is string => !!t && t.length >= 3 && all.indexOf(t) === i);
  for (const t of tries) {
    const found = await searchByName(t, fetcher);
    if (found.length) return found;
  }
  return [];
}

async function searchByName(text: string, fetcher: Fetcher): Promise<Place[]> {
  const url =
    "https://nominatim.openstreetmap.org/search?" +
    new URLSearchParams({ q: text, format: "jsonv2", countrycodes: "tg", limit: "6", "accept-language": "fr", viewbox: LOME_BOX, bounded: "0" });
  const res = await fetcher(url, {
    headers: { "User-Agent": "Zedeka/1.0 (livraison a Lome; contact: zedeka.poinderecharge.com)" },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`Recherche indisponible (${res.status})`);
  const rows = (await res.json()) as { lat: string; lon: string; name?: string; display_name?: string }[];
  return rows
    .map((r) => {
      const parts = (r.display_name ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const name = r.name || parts[0] || text;
      return {
        latitude: Number(r.lat),
        longitude: Number(r.lon),
        name,
        // Quartier et ville, sans le pays ni le nom déjà affiché.
        detail: parts.filter((p) => p !== name && p !== "Togo").slice(0, 3).join(", "),
      };
    })
    .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
}

// Robot WhatsApp : position tirée d'un lien collé dans la conversation, comme le formulaire de l'appli. Un lien
// share.google qui mène à une recherche Google (nom du lieu, sans coordonnées) est cherché par ce nom.
export async function pointFromLink(text: string, fetcher: Fetcher = fetch): Promise<LatLng | null> {
  if (!looksLikeLink(text.trim())) return null;
  const [first] = await searchPlaces(text, fetcher);
  return first ? { latitude: first.latitude, longitude: first.longitude } : null;
}

// Quartier d'une position (OpenStreetMap, recherche inverse) : « Agoè Assiyéyé », « Adidogomé »… null si inconnu.
export async function quarterName(p: LatLng, fetcher: Fetcher = fetch): Promise<string | null> {
  const url =
    "https://nominatim.openstreetmap.org/reverse?" +
    new URLSearchParams({ lat: p.latitude.toFixed(6), lon: p.longitude.toFixed(6), format: "jsonv2", zoom: "16", "accept-language": "fr" });
  const res = await fetcher(url, {
    headers: { "User-Agent": "Zedeka/1.0 (livraison a Lome; contact: zedeka.poinderecharge.com)" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const a = ((await res.json()) as { address?: Record<string, string> }).address ?? {};
  const name = a.neighbourhood ?? a.quarter ?? a.suburb ?? a.city_district ?? a.village ?? a.town ?? null;
  return name ? name.trim().slice(0, 60) || null : null;
}
