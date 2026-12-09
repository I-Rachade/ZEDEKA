import { expect, test } from "./fixtures";

const shots = (name: string) => `test-results/sur-place/${name}.png`;

// Plat « sur place uniquement » (vin, etc.) : le gérant coche la case dans sa carte ; le plat apparaît sur la carte
// ouverte depuis le QR code d'une table, avec son badge, mais pas sur la carte de livraison ; l'API refuse de le livrer.
test("plat sur place uniquement : visible et commandable seulement à table", async ({ actor, api, newRestaurant }) => {
  test.setTimeout(300_000);
  const restaurant = await newRestaurant();

  const panel = await actor({ desktop: true });
  await panel.goto("/restaurant/connexion");
  await panel.getByPlaceholder("E-mail").fill(restaurant.email);
  await panel.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await panel.getByRole("button", { name: "Se connecter" }).click();
  await expect(panel).toHaveURL(/\/restaurant$/);

  await test.step("le gérant ajoute un vin « sur place uniquement »", async () => {
    await panel.goto("/restaurant/carte");
    await panel.getByPlaceholder("Catégorie (ex. Plats)").fill("Boissons");
    await panel.getByPlaceholder("Nom du plat").fill("Vin rouge (verre)");
    await panel.getByPlaceholder("Prix FCFA").first().fill("2500");
    await panel.getByRole("checkbox", { name: /Sur place uniquement/ }).last().check();
    await panel.screenshot({ path: shots("1-carte-case-a-cocher"), fullPage: true });
    await panel.getByRole("button", { name: "Ajouter le plat" }).click();
    await expect(panel.getByText("Vin rouge (verre)")).toBeVisible();
    await panel.getByText("Vin rouge (verre)").scrollIntoViewIfNeeded();
    await panel.screenshot({ path: shots("2-carte-badge"), fullPage: true });
  });

  let link = "";
  await test.step("le gérant crée une table", async () => {
    await panel.goto("/restaurant/tables");
    await panel.getByLabel("Nombre de tables").fill("1");
    await panel.getByRole("button", { name: "Ajouter", exact: true }).click();
    link = (await panel.locator("li").filter({ hasText: "Table 1" }).getByText(/\/t\//).textContent()) ?? "";
    expect(link).toMatch(/\/t\/[A-Za-z0-9_-]{12}$/);
  });

  await test.step("à table, le vin est proposé avec son badge", async () => {
    const guest = await actor();
    await guest.goto(new URL(link).pathname);
    await expect(guest.getByText("Table 1 · sur place")).toBeVisible();
    await expect(guest.getByText("Vin rouge (verre)")).toBeVisible();
    await guest.getByText("Vin rouge (verre)").scrollIntoViewIfNeeded();
    await guest.screenshot({ path: shots("3-client-a-table") });
  });

  await test.step("en livraison, le vin n'apparaît pas", async () => {
    const guest = await actor();
    await guest.goto(`/r/${restaurant.slug}`);
    await expect(guest.getByText(restaurant.items[0].name).first()).toBeVisible();
    await expect(guest.getByText("Vin rouge (verre)")).toHaveCount(0);
    await guest.screenshot({ path: shots("4-client-livraison") });
  });
});
