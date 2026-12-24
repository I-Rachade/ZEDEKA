// Réessai des lectures de l'API faites pendant le rendu des pages (src/lib/serverApi.ts). Sans import : testé tel quel
// par e2e/tests/pages-erreur-logique.spec.ts.

// Seules une coupure réseau et ces réponses (passerelle ou API momentanément indisponible) sont refaites. Une 500 est
// une erreur de l'API elle-même : la refaire doublerait la charge pendant une panne sans rien réparer.
const RETRYABLE = new Set([502, 503, 504]);
export const RETRY_AFTER_MS = 250;

export const shouldRetry = (res: Response | null): boolean => !res || RETRYABLE.has(res.status);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Une seule nouvelle tentative ; l'échec de la seconde remonte tel quel (page d'erreur).
export async function readWithRetry(once: () => Promise<Response>, wait: (ms: number) => Promise<void> = pause): Promise<Response> {
  const first = await once().catch(() => null);
  if (!shouldRetry(first)) return first!;
  // Corps de la première réponse jamais lu : libéré, sinon la connexion reste ouverte jusqu'au ramasse-miettes.
  await first?.body?.cancel().catch(() => {});
  await wait(RETRY_AFTER_MS);
  return once();
}
