import { expect, test } from "./fixtures";

const shots = (name: string) => `test-results/vente-comptoir/${name}.png`;

// Vente au comptoir sur téléphone : chaque plat touché affiche sa quantité sur sa tuile, une barre fixe en bas
// donne le nombre d'articles et le total, le ticket s'ouvre par-dessus la carte, et « Vider » efface tout après
// confirmation (vidéo du 29/12 : le ticket se remplissait sans qu'on le voie).
test("vente au comptoir sur téléphone : quantité sur le plat, barre du total, ticket et « Vider »", async ({ actor, admin, api, newRestaurant }) => {
  test.setTimeout(180_000);
  const restaurant = await newRestaurant();
  await admin.patch(`/admin/restaurants/${restaurant.id}`, { counterEnabled: true });

  const page = await actor();
  await page.goto("/restaurant/connexion");
  await page.getByRole("button", { name: "E-mail", exact: true }).click();
  await page.getByPlaceholder("E-mail").fill(restaurant.email);
  await page.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/restaurant$/);

  await test.step("hors mode caisse : « Vente » dans la barre du bas (téléphone), « Vente au comptoir » et « Cuisine » en haut (tablette)", async () => {
    const vente = page.getByRole("navigation").last().getByRole("link", { name: /Vente/ });
    await expect(vente).toBeVisible();
    await expect(page.getByText("Aucune commande en cours.")).toBeVisible();
    await page.screenshot({ path: shots("0-acces-telephone") });

    const tablet = await actor({ desktop: true });
    await tablet.setViewportSize({ width: 1280, height: 800 });
    await tablet.goto("/restaurant/connexion");
    await tablet.getByRole("button", { name: "E-mail", exact: true }).click();
    await tablet.getByPlaceholder("E-mail").fill(restaurant.email);
    await tablet.getByPlaceholder("Mot de passe").fill(restaurant.password);
    await tablet.getByRole("button", { name: "Se connecter" }).click();
    await expect(tablet.getByRole("banner").getByRole("link", { name: "Vente au comptoir" })).toBeVisible();
    await expect(tablet.getByText("Aucune commande en cours.")).toBeVisible();
    await tablet.screenshot({ path: shots("0-acces-tablette") });
    await tablet.getByRole("banner").getByRole("link", { name: "Cuisine" }).click();
    await expect(tablet).toHaveURL(/\/restaurant\/caisse\?vue=tableau$/);
    await expect(tablet.getByText("· Mode caisse")).toBeVisible();

    await vente.click();
    await expect(page).toHaveURL(/\/restaurant\/caisse\/nouvelle$/);
  });

  const tile = (name: string) => page.getByTestId("counter-tile").filter({ hasText: name });
  const bar = page.getByRole("button", { name: /Voir le ticket/ });

  await test.step("un plat touché affiche sa quantité, la barre du bas le total", async () => {
    await expect(bar).toBeHidden();
    await tile("Riz au poulet").getByRole("button", { name: /Riz au poulet/ }).click();
    await tile("Riz au poulet").getByRole("button", { name: /Riz au poulet/ }).click();
    await tile("Jus de bissap").getByRole("button", { name: /Jus de bissap/ }).click();
    await expect(tile("Riz au poulet")).toContainText("2");
    await expect(page.getByRole("status")).toContainText("+1 Jus de bissap");
    await expect(bar).toContainText("Ticket · 3 articles");
    await expect(bar).toContainText("5 500 FCFA");
    await page.screenshot({ path: shots("1-grille-quantites") });
  });

  await test.step("« − » sur le plat retire un exemplaire", async () => {
    await tile("Riz au poulet").getByRole("button", { name: "Retirer un" }).click();
    await expect(bar).toContainText("Ticket · 2 articles");
    await expect(bar).toContainText("3 000 FCFA");
    await tile("Jus de bissap").getByRole("button", { name: "Retirer un" }).click();
    await expect(tile("Jus de bissap").getByRole("button", { name: "Retirer un" })).toBeHidden();
  });

  await test.step("le ticket s'ouvre d'un toucher, « Vider » demande une confirmation", async () => {
    await tile("Fufu sauce graine").getByRole("button", { name: /Fufu sauce graine/ }).click();
    await bar.click();
    const send = page.getByRole("button", { name: /Envoyer en cuisine/ });
    await expect(send).toBeVisible();
    await expect(send).toContainText("4 500 FCFA");
    await page.screenshot({ path: shots("2-ticket-ouvert") });

    await page.getByRole("button", { name: "Vider", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Vider le ticket ?")).toBeVisible();
    await page.screenshot({ path: shots("3-vider-confirmation") });
    await dialog.getByRole("button", { name: "Annuler" }).click();
    await expect(send).toContainText("4 500 FCFA");
    await page.getByRole("button", { name: "Vider", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Vider" }).click();
    await expect(send).toBeHidden();
    await expect(bar).toBeHidden();
    await expect(tile("Riz au poulet").getByRole("button", { name: "Retirer un" })).toBeHidden();
  });

  await test.step("la vente part en cuisine depuis le ticket", async () => {
    await tile("Fufu sauce graine").getByRole("button", { name: /Fufu sauce graine/ }).click();
    await bar.click();
    await page.getByRole("button", { name: /Envoyer en cuisine/ }).click();
    await expect(page.getByText("Commande envoyée en cuisine")).toBeVisible();
    const code = (await page.locator("p.font-mono").textContent())?.trim() ?? "";
    expect((await api.get<{ total: number }>(`/orders/${code}`)).total).toBe(2000);
  });

  await test.step("tablette : plein écran, rubriques à gauche, ticket à droite, « Quitter » revient à l'espace", async () => {
    const tab = await actor({ desktop: true });
    await tab.setViewportSize({ width: 1280, height: 800 });
    await tab.goto("/restaurant/connexion");
    await tab.getByRole("button", { name: "E-mail", exact: true }).click();
    await tab.getByPlaceholder("E-mail").fill(restaurant.email);
    await tab.getByPlaceholder("Mot de passe").fill(restaurant.password);
    await tab.getByRole("button", { name: "Se connecter" }).click();
    await expect(tab).toHaveURL(/\/restaurant$/);
    await tab.goto("/restaurant/caisse/nouvelle");
    const rail = tab.getByRole("navigation", { name: "Rubriques" });
    await expect(rail.getByRole("button", { name: /Plats/ })).toBeVisible();
    // Plein écran : pas de menu de l'espace restaurant.
    await expect(tab.getByRole("link", { name: "Tableau de bord" })).toHaveCount(0);
    const t = (name: string) => tab.getByTestId("counter-tile").filter({ hasText: name }).getByRole("button", { name: new RegExp(name) });
    await t("Riz au poulet").click();
    await t("Riz au poulet").click();
    await t("Jus de bissap").click();
    await expect(tab.getByRole("button", { name: /Envoyer en cuisine/ })).toContainText("5 500 FCFA");
    await tab.screenshot({ path: shots("4-plein-ecran-tablette") });
    await rail.getByRole("button", { name: /Boissons/ }).click();
    await expect(tab.getByTestId("counter-tile")).toHaveCount(1);
    await tab.getByRole("button", { name: "Quitter" }).click();
    await expect(tab).toHaveURL(/\/restaurant$/);
  });
});
