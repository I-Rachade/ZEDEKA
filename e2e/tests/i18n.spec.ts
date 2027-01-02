import { expect, test, uniquePhone } from "./fixtures";

// Français par défaut, anglais au choix (bouton FR / EN) : le choix tient après rechargement (cookie « lang »),
// vaut aussi pour les pages rendues côté serveur et pour les messages d'erreur de l'API.

test("passage du français à l'anglais et retour", async ({ page, context, newRestaurant }) => {
  const restaurant = await newRestaurant();
  await page.goto("/app/connexion");
  await expect(page.getByRole("button", { name: "Créer un compte en 1 minute" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();

  await page.getByRole("group", { name: "Langue" }).getByRole("button", { name: "EN" }).click();
  await expect(page.getByRole("button", { name: "Create an account in 1 minute" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === "lang")?.value).toBe("en");

  // Le choix reste après rechargement.
  await page.reload();
  await expect(page.getByRole("button", { name: "Create an account in 1 minute" })).toBeVisible();

  // Message d'erreur de l'API traduit lui aussi.
  // Le dictionnaire anglais arrive après le rechargement (serveur de dev lent) : on attend qu'il soit chargé avant de saisir.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Phone number").fill(uniquePhone());
  await page.getByLabel("PIN code").fill("4826");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Wrong phone, email or PIN")).toBeVisible();

  // Page rendue côté serveur : carte du restaurant en anglais.
  await page.goto(`/r/${restaurant.slug}`);
  await expect(page.getByText("Min. order")).toBeVisible();
  // Page arrivée en anglais : l'hydratation attend le dictionnaire (I18nProvider), long à compiler sous `next dev`.
  // Un toucher avant la fin de l'hydratation est perdu : on attend la fin du chargement avant d'ajouter le plat.
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Add Riz au poulet" }).click();
  await expect(page.getByRole("link", { name: /^Order · 1 item\b/ })).toBeVisible();

  // Retour au français (page arrivée en anglais : même attente de l'hydratation avant de toucher FR).
  await page.goto("/app/connexion");
  await page.waitForLoadState("networkidle");
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "FR" }).click();
  await expect(page.getByRole("button", { name: "Créer un compte en 1 minute" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Se connecter", exact: true })).toBeVisible();
});

test("passage à l'anglais sans rechargement : dictionnaire chargé à part, textes calculés en anglais", async ({ page, admin, newRestaurant }) => {
  // Deux restaurants rapides : la rangée « Livraison rapide » de l'accueil, titre calculé dans un useMemo([t]).
  for (let i = 0; i < 2; i++) await admin.patch(`/admin/restaurants/${(await newRestaurant()).id}`, { deliveryTimeMin: 10, deliveryTimeMax: 20 });

  // Le dictionnaire anglais est un fichier à part : jamais téléchargé en français.
  const english: string[] = [];
  page.on("response", async (res) => {
    if (!res.url().includes("/_next/static/chunks/")) return;
    if ((await res.text().catch(() => "")).includes("Fast delivery · {n} min or less")) english.push(res.url());
  });
  await page.goto("/app/connexion");
  await expect(page.getByRole("button", { name: "Créer un compte en 1 minute" })).toBeVisible();
  // Repère posé dans la page : il disparaîtrait avec un rechargement.
  await page.evaluate(() => Object.assign(window, { sansRechargement: true }));
  expect(english).toEqual([]);

  await page.getByRole("group", { name: "Langue" }).getByRole("button", { name: "EN" }).click();
  // Aucun texte français entre le clic et l'arrivée du dictionnaire : l'onglet passe directement en anglais.
  await expect(page.getByRole("button", { name: "Create an account in 1 minute" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Créer un compte en 1 minute" })).toHaveCount(0);
  expect(english).toHaveLength(1);

  // Navigation interne vers l'accueil : titres calculés en anglais, toujours sans rechargement.
  // Pastille de `next dev` (absente en ligne) posée sur l'onglet Accueil.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByText("Fast delivery · 30 min or less")).toBeVisible();
  await expect(page.getByText("Livraison rapide · 30 min ou moins")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { sansRechargement?: boolean }).sansRechargement)).toBe(true);
  // Le dictionnaire n'est pas téléchargé une seconde fois.
  expect(english).toHaveLength(1);
});
