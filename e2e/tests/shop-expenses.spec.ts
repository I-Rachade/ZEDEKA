import { expect, test } from "./fixtures";

// Dépenses du commerce (plan 2027, module R) : une vente au comptoir (2 500 FCFA, 5 % de commission), deux dépenses notées, le reste de la journée
// se calcule ; une dépense supprimée sort du calcul.
test("dépenses du commerce : ventes moins dépenses du jour", async ({ actor, admin, newRestaurant }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();
  await admin.patch(`/admin/restaurants/${restaurant.id}`, { counterEnabled: true });

  const page = await actor({ desktop: true });
  await page.goto("/restaurant/connexion");
  await page.getByRole("button", { name: "E-mail", exact: true }).click();
  await page.getByPlaceholder("E-mail").fill(restaurant.email);
  await page.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/restaurant$/);

  await test.step("une vente au comptoir de 2 500 FCFA", async () => {
    await page.goto("/restaurant/caisse/nouvelle");
    await page.getByTestId("counter-tile").filter({ hasText: "Riz au poulet" }).getByRole("button", { name: /Riz au poulet/ }).click();
    const bar = page.getByRole("button", { name: /Voir le ticket/ });
    if (await bar.isVisible()) await bar.click();
    await page.getByRole("button", { name: /Envoyer en cuisine/ }).click();
    await expect(page.getByText("Commande envoyée en cuisine")).toBeVisible();
  });

  const tile = (name: string) => page.getByRole("region", { name: "Résultat du jour" }).locator("div").filter({ hasText: name }).first();
  await test.step("deux dépenses, puis le reste du jour", async () => {
    await page.goto("/restaurant/depenses");
    await expect(page.getByRole("heading", { name: "Dépenses et bénéfice" })).toBeVisible();
    await expect(tile("Ventes nettes")).toContainText("2 375 FCFA");
    await page.getByLabel("Montant (FCFA)").fill("1000");
    await page.getByLabel("Détail (facultatif)").fill("Tomates");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(page.getByText("Tomates")).toBeVisible();
    await page.getByLabel("Catégorie").selectOption("GAZ");
    await page.getByLabel("Montant (FCFA)").fill("500");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(tile("Dépenses")).toContainText("1 500 FCFA");
    await expect(tile("Reste")).toContainText("875 FCFA");
    await page.screenshot({ path: "test-results/depenses/1-depenses-jour.png", fullPage: true });
  });

  await test.step("une dépense supprimée sort du calcul", async () => {
    await page.locator("li").filter({ hasText: "Tomates" }).getByRole("button", { name: "Supprimer" }).click();
    await expect(tile("Reste")).toContainText("1 875 FCFA");
  });
});
