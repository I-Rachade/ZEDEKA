// Retour après la connexion (?suite=…) : une page du site seulement. « //exemple.com » ou « /\exemple.com » mènent
// à un autre site (audit du 15 décembre 2026).
export function safeNext(suite: string | null | undefined, fallback = "/app"): string {
  return suite && /^\/(?![/\\])/.test(suite) ? suite : fallback;
}
