// Kit « Commandez chez nous » (plan 2027, module F) : l'affiche QR ouvre /r/<slug>?via=qr, le lien partagé par le
// commerce /r/<slug>?via=lien. L'origine est gardée 24 h pour ce commerce, puis envoyée avec la commande.
export type DirectVia = "QR" | "LIEN";
const KEY = "zedeka.via";
const DAY = 86_400_000;

type Stored = Record<string, { via: DirectVia; at: number }>;

function read(): Stored {
  try {
    return (JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Stored | null) ?? {};
  } catch {
    return {};
  }
}

export function parseVia(value: string | null): DirectVia | null {
  const v = value?.trim().toLowerCase();
  return v === "qr" ? "QR" : v === "lien" ? "LIEN" : null;
}

export function rememberVia(slug: string, search: string) {
  const via = parseVia(new URLSearchParams(search).get("via"));
  if (!via) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...read(), [slug]: { via, at: Date.now() } }));
  } catch {
    // stockage indisponible : la commande passe, sans origine
  }
}

export function viaFor(slug: string, now = Date.now()): DirectVia | undefined {
  if (typeof window === "undefined") return undefined;
  const hit = read()[slug];
  return hit && now - hit.at < DAY ? hit.via : undefined;
}

// Adresse de la page du commerce, marquée selon le support (affiche ou lien partagé).
export const directLink = (origin: string, slug: string, via: DirectVia) => `${origin}/r/${encodeURIComponent(slug)}?via=${via.toLowerCase()}`;
