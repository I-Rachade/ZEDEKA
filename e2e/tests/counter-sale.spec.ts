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
  await page.goto("/restaurant/caisse/nouvelle");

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
});
