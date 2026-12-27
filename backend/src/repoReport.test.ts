import { describe, expect, it } from "vitest";
import { dispatchRepoReport, refusal, reportIsStale } from "./repoReport.js";

describe("rapport du dépôt à l'heure pour le bilan", () => {
  it("lance le workflow sur la branche par défaut du dépôt", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return url.endsWith("/dispatches") ? new Response(null, { status: 204 }) : Response.json({ default_branch: "principale" });
    };
    expect(await dispatchRepoReport("jeton", "moi/depot", fetcher)).toBeNull();
    expect(calls[1].url).toBe("https://api.github.com/repos/moi/depot/actions/workflows/bilan-quotidien.yml/dispatches");
    expect(JSON.parse(calls[1].init!.body as string)).toEqual({ ref: "principale" });
    expect((calls[1].init!.headers as Record<string, string>).Authorization).toBe("Bearer jeton");
  });

  it("ne fait rien sans jeton, et dit pourquoi GitHub refuse", async () => {
    let called = false;
    expect(await dispatchRepoReport(undefined, "moi/depot", async () => ((called = true), new Response()))).toBe("pas de jeton");
    expect(called).toBe(false);
    expect(await dispatchRepoReport("jeton", "moi/depot", async () => new Response("{}", { status: 401 }))).toBe("jeton refusé ou expiré");
    const dispatchRefused = async (url: string) =>
      url.endsWith("/dispatches") ? new Response("{}", { status: 403 }) : Response.json({ default_branch: "principale" });
    expect(await dispatchRepoReport("jeton", "moi/depot", dispatchRefused)).toBe("droits du jeton insuffisants ou limite de GitHub atteinte");
    expect(await dispatchRepoReport("jeton", "moi/depot", async () => Promise.reject(new Error("réseau")))).toBe("GitHub injoignable");
  });

  it("raison du refus en mots, sans chiffres (le journal les masque)", () => {
    for (const status of [400, 401, 403, 404, 422, 429, 500, 503]) expect(refusal(status)).not.toMatch(/\d/);
    expect(refusal(404)).toBe("dépôt ou workflow introuvable, ou jeton sans accès au dépôt");
    expect(refusal(502)).toBe("GitHub en panne");
  });

  it("rapport absent, illisible ou de la veille : à refaire ; rapport du matin : bon", () => {
    const now = new Date("2026-11-26T07:00:00Z");
    expect(reportIsStale(null, now)).toBe(true);
    expect(reportIsStale("pas du json", now)).toBe(true);
    expect(reportIsStale(JSON.stringify({ generatedAt: "2026-11-25T15:54:55Z" }), now)).toBe(true);
    expect(reportIsStale(JSON.stringify({ generatedAt: "2026-11-26T05:38:00Z" }), now)).toBe(false);
  });
});
