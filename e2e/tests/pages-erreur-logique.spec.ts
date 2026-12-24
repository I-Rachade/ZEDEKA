import { expect, test } from "@playwright/test";
import { readWithRetry } from "../../frontend/src/lib/apiRetry";
import { homeOf, missing } from "../../frontend/src/components/fallbackRoutes";

// Logique des pages d'erreur et du réessai des lectures de l'API, sans navigateur (le site n'a pas de tests unitaires).

const t = (fr: string) => fr;

test.describe("page introuvable : texte et sortie selon l'adresse", () => {
  test("commerce : introuvable, sans affirmer qu'il a quitté Zedeka", () => {
    expect(missing("/r/chez-amaa", t).title).toBe("Commerce introuvable");
    expect(missing("/r/chez-amaa", t).text).toBe("Le lien est peut-être ancien ou mal recopié.");
    expect(homeOf("/r/chez-amaa", t)).toEqual({ href: "/app", label: "Voir les restaurants" });
  });

  test("tablette d'avis : texte propre, sans commande ni sortie", () => {
    const { title, text, more } = missing("/avis/jeton-perdu", t);
    expect(title).toBe("Cette tablette d'avis n'est plus reliée");
    expect(`${title} ${text}`).not.toMatch(/commande/i);
    expect(more).toBeUndefined();
    expect(homeOf("/avis/jeton-perdu", t)).toBeNull();
  });

  test("suivi : le code et le téléphone sont demandés", () => {
    for (const path of ["/commande/ZD-ZZZZ-ZZZZ", "/suivi/inconnu"]) {
      const { title, text, more } = missing(path, t);
      expect(title).toBe("Commande introuvable");
      expect(text).toContain("téléphone utilisé pour commander");
      expect(more).toEqual({ href: "/suivi", label: "Suivre une commande" });
    }
  });

  test("QR de table et borne : le restaurant aide, la borne ne sort pas", () => {
    expect(missing("/t/table-inconnue", t).title).toBe("Ce QR code n'est plus valable");
    expect(homeOf("/t/table-inconnue", t)).toEqual({ href: "/app", label: "Voir les restaurants" });
    expect(missing("/borne/inconnue", t).title).toBe("Ce QR code n'est plus valable");
    expect(homeOf("/borne/inconnue", t)).toBeNull();
  });

  test("espaces de l'équipe : retour à l'espace ; écran du bureau et prospection gérés", () => {
    for (const space of ["admin", "restaurant", "livreur", "marchand", "ecran"])
      expect(homeOf(`/${space}/page-perdue`, t)).toEqual({ href: `/${space}`, label: "Retour à mon espace" });
    expect(missing("/terrain/jeton-perdu", t).title).toBe("Ce lien de prospection n'est plus valable");
    expect(homeOf("/terrain/jeton-perdu", t)).toBeNull();
    // « /ecran-technique » n'est pas l'écran du bureau.
    expect(homeOf("/ecran-technique/x", t)).toEqual({ href: "/app", label: "Voir les restaurants" });
    expect(missing("/nimporte-quoi", t).title).toBe("Cette page n'existe pas");
  });
});

test.describe("lecture de l'API refaite une fois", () => {
  const noWait = async () => {};
  const reply = (status: number) => {
    let cancelled = false;
    const body = new ReadableStream({ cancel: () => void (cancelled = true) });
    return { res: new Response(body, { status }), cancelled: () => cancelled };
  };

  for (const status of [502, 503, 504])
    test(`réponse ${status} : refaite une fois, le corps de la première est libéré`, async () => {
      const first = reply(status);
      const calls: number[] = [];
      const res = await readWithRetry(async () => (calls.push(1), calls.length === 1 ? first.res : new Response("{}", { status: 200 })), noWait);
      expect(calls.length).toBe(2);
      expect(res.status).toBe(200);
      expect(first.cancelled()).toBe(true);
    });

  test("erreur 500 de l'API : pas refaite (la charge ne double pas pendant une panne)", async () => {
    let calls = 0;
    const res = await readWithRetry(async () => (calls++, new Response("", { status: 500 })), noWait);
    expect(calls).toBe(1);
    expect(res.status).toBe(500);
  });

  test("404 et 200 : rendues telles quelles", async () => {
    for (const status of [200, 404]) {
      let calls = 0;
      const res = await readWithRetry(async () => (calls++, new Response(status === 200 ? "{}" : null, { status })), noWait);
      expect([calls, res.status]).toEqual([1, status]);
    }
  });

  test("coupure réseau : refaite une fois, après une courte pause ; la seconde coupure remonte", async () => {
    const waits: number[] = [];
    let calls = 0;
    const res = await readWithRetry(
      async () => {
        if (++calls === 1) throw new TypeError("fetch failed");
        return new Response("{}", { status: 200 });
      },
      async (ms) => void waits.push(ms),
    );
    expect([calls, res.status, waits]).toEqual([2, 200, [250]]);
    await expect(readWithRetry(async () => Promise.reject(new TypeError("fetch failed")), noWait)).rejects.toThrow("fetch failed");
  });
});
