import { createdCode, expect, test, uniquePhone } from "./fixtures";

// Kit « Commandez chez nous » (plan 2027, module F) : le gérant trouve son lien et son affiche QR ; un client arrive par
// le lien partagé et commande ; la commande est comptée « Par votre lien » dans l'espace du restaurant.
test("kit Commandez chez nous : lien partagé, commande comptée", async ({ actor, newRestaurant }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();

  const panel = await actor({ desktop: true });
  await panel.goto("/restaurant/connexion");
  await panel.getByRole("button", { name: "E-mail", exact: true }).click();
  await panel.getByPlaceholder("E-mail").fill(restaurant.email);
  await panel.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await panel.getByRole("button", { name: "Se connecter" }).click();
  await expect(panel).toHaveURL(/\/restaurant$/);

  let link = "";
  await test.step("le gérant ouvre son kit", async () => {
    await panel.goto("/restaurant/partager");
    await expect(panel.getByRole("heading", { name: restaurant.name })).toBeVisible();
    await expect(panel.getByAltText(`QR code de ${restaurant.name}`)).toBeVisible();
    await expect(panel.getByRole("link", { name: "Partager sur WhatsApp" })).toHaveAttribute("href", /wa\.me/);
    link = (await panel.getByText(/\?via=lien$/).textContent()) ?? "";
    expect(link).toContain(`/r/${restaurant.slug}?via=lien`);
    await panel.screenshot({ path: "test-results/kit/1-kit-commandez-chez-nous.png", fullPage: true });
  });

  await test.step("un client arrive par le lien et commande", async () => {
    const guest = await actor({ geolocation: { latitude: restaurant.latitude + 0.02, longitude: restaurant.longitude } });
    await guest.goto(new URL(link).pathname + new URL(link).search);
    await guest.getByRole("button", { name: `Ajouter ${restaurant.items[0].name}` }).click();
    await guest.getByRole("link", { name: /^Commander · 1 article/ }).click();
    await guest.getByLabel("Votre nom").fill("Ama Lawson");
    await guest.getByLabel("Téléphone", { exact: true }).fill(uniquePhone());
    await guest.getByRole("button", { name: /^Commander/ }).click();
    await expect(guest.getByRole("heading", { name: "C'est commandé !" })).toBeVisible();
    expect(await createdCode(guest)).toMatch(/^ZD-/);
  });

  await test.step("la commande est comptée dans le kit", async () => {
    await panel.reload();
    const tile = panel.getByText("Par votre lien").locator("..");
    await expect(tile).toContainText("1");
    await expect(panel.getByText("Par le QR code").locator("..")).toContainText("0");
  });
});
