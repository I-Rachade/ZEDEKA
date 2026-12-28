// Rapport du dépôt (workflow GitHub « Bilan quotidien », fichier bilan.json de la branche « bilan ») à l'heure pour le
// bilan de 6 h. GitHub lance les workflows planifiés avec plusieurs heures de retard (vers 16 h au lieu de 5 h 30) :
// l'API le lance donc elle-même à 5 h 30 (secret GITHUB_DISPATCH_TOKEN), le relance à 6 h 30 si le rapport lu à 6 h
// date encore d'un jour précédent, et refait alors le bilan à 7 h.

const WORKFLOW = "bilan-quotidien.yml";
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

// Lance le workflow sur la branche par défaut du dépôt. Jeton GitHub à grain fin limité à ce dépôt, droit « Actions :
// lecture et écriture ». Rend null si GitHub a accepté, sinon la raison du refus en mots (le journal des erreurs
// masque les chiffres, d'où des mots plutôt que le code HTTP). Rien n'est levé : le cron continue.
export async function dispatchRepoReport(token: string | undefined, repo: string, fetcher: Fetcher = fetch): Promise<string | null> {
  if (!token) return "pas de jeton";
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "zedeka-api",
  };
  try {
    const info = await fetcher(`https://api.github.com/repos/${repo}`, { headers });
    if (!info.ok) return refusal(info.status);
    const { default_branch: ref } = (await info.json()) as { default_branch?: string };
    if (!ref) return "branche par défaut inconnue";
    const res = await fetcher(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ ref }),
    });
    return res.status === 204 ? null : refusal(res.status);
  } catch {
    return "GitHub injoignable";
  }
}

// Code de réponse de GitHub → cause probable, pour le journal des erreurs de l'écran technique.
export function refusal(status: number): string {
  if (status === 401) return "jeton refusé ou expiré";
  if (status === 403 || status === 429) return "droits du jeton insuffisants ou limite de GitHub atteinte";
  if (status === 404) return "dépôt ou workflow introuvable, ou jeton sans accès au dépôt";
  if (status === 422) return "branche ou workflow refusé par GitHub";
  if (status >= 500) return "GitHub en panne";
  return "réponse inattendue de GitHub";
}

// Rapport du bilan absent ou fait un jour précédent (colonne SecurityAudit.ci, JSON ; jours en UTC, heure de Lomé) :
// le bilan doit être refait.
export function reportIsStale(ci: string | null | undefined, now: Date): boolean {
  if (!ci) return true;
  try {
    const at = Date.parse((JSON.parse(ci) as { generatedAt?: string }).generatedAt ?? "");
    return !(at >= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  } catch {
    return true;
  }
}
