// Retour après la connexion (?suite=…) : une page du site seulement. « //exemple.com » ou « /\exemple.com » mènent
// à un autre site (audit du 15 décembre 2026).
export function safeNext(suite: string | null | undefined, fallback = "/app"): string {
  if (!suite || suite[0] !== "/" || suite[1] === "/" || suite[1] === "\\") return fallback;
  return suite;
}
