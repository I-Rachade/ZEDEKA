import { expect, test } from "./fixtures";

// Clôture de caisse du soir (plan 2027, module K) : deux ventes encaissées au comptoir, puis la clôture : total par
// personne, fond de caisse et comptage du tiroir, écart affiché et enregistré.
test("clôture de caisse : encaissé du jour, comptage du tiroir et écart", async ({ actor, admin, newRestaurant }) => {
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

  const tile = (name: string) => page.getByTestId("counter-tile").filter({ hasText: name });
  for (const dish of ["Riz au poulet", "Fufu sauce graine"]) {
    await test.step(`vente encaissée au comptoir : ${dish}`, async () => {
      await page.goto("/restaurant/caisse/nouvelle");
      await tile(dish).getByRole("button", { name: new RegExp(dish) }).click();
      const bar = page.getByRole("button", { name: /Voir le ticket/ });
      if (await bar.isVisible()) await bar.click();
      await page.getByRole("button", { name: /Envoyer en cuisine/ }).click();
      await expect(page.getByText("Commande envoyée en cuisine")).toBeVisible();
      await expect(page.getByText(/· Encaissée$/)).toBeVisible();
    });
  }

  await test.step("la clôture montre l'encaissé et calcule l'écart", async () => {
    await page.goto("/restaurant/caisse/cloture");
    await expect(page.getByRole("heading", { name: "Clôture de caisse" })).toBeVisible();
    const total = page.getByRole("row").filter({ hasText: "Total" });
    await expect(total).toContainText("2");
    await expect(total).toContainText("4 500 FCFA");
    await page.getByLabel("Fond de caisse du matin (FCFA)").fill("10000");
    await page.getByLabel("Espèces comptées ce soir (FCFA)").fill("14000");
    await expect(page.getByText("14 500 FCFA")).toBeVisible();
    await expect(page.getByText("−500 FCFA")).toBeVisible();
    await page.getByRole("button", { name: "Clôturer la caisse" }).click();
    await expect(page.getByText(/^Clôturée par /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Mettre à jour la clôture" })).toBeVisible();
    await page.screenshot({ path: "test-results/cloture/1-cloture-caisse.png", fullPage: true });
  });
});
