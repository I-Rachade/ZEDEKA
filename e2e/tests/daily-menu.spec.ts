import { expect, test, uniquePhone } from "./fixtures";

const DAY_LABELS = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];

// Menu du jour (plan 2027, module L) : le gérant met un plat en « Plat du jour » servi aujourd'hui ; un autre plat n'est
// servi qu'un autre jour. Le client voit le plat du jour en tête de la carte, l'autre grisé, et l'API le refuse.
test("menu du jour : plat du jour en tête, plat d'un autre jour refusé", async ({ actor, admin, api, newRestaurant }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();
  const today = new Date().getUTCDay();
  const other = (today + 2) % 7;
  const juice = restaurant.items.find((i) => i.name === "Jus de bissap")!;
  await admin.patch(`/admin/items/${juice.id}`, { serveDays: String(other) });

  const panel = await actor({ desktop: true });
  await panel.goto("/restaurant/connexion");
  await panel.getByRole("button", { name: "E-mail", exact: true }).click();
  await panel.getByPlaceholder("E-mail").fill(restaurant.email);
  await panel.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await panel.getByRole("button", { name: "Se connecter" }).click();
  await expect(panel).toHaveURL(/\/restaurant$/);

  await test.step("le gérant met le riz en plat du jour, servi aujourd'hui", async () => {
    await panel.goto("/restaurant/carte");
    const row = panel.locator("li").filter({ hasText: "Riz au poulet" }).filter({ has: panel.getByRole("button", { name: "Modifier" }) });
    await row.getByRole("button", { name: "Modifier" }).click();
    const form = panel.locator("form").filter({ has: panel.getByText("Menu du jour") });
    await form.getByLabel(DAY_LABELS[today], { exact: true }).check();
    await form.getByLabel(/Plat du jour/).check();
    await form.getByRole("button", { name: "Enregistrer" }).click();
    await expect(panel.locator("li").filter({ hasText: "Riz au poulet" }).getByText("Plat du jour")).toBeVisible();
    await panel.screenshot({ path: "test-results/menu-du-jour/1-carte-gerant.png", fullPage: true });
  });

  await test.step("le client voit le plat du jour en tête et le jus grisé", async () => {
    const guest = await actor();
    await guest.goto(`/r/${restaurant.slug}`);
    await expect(guest.getByRole("heading", { name: "Plat du jour" })).toBeVisible();
    await expect(guest.getByText("Pas servi maintenant").first()).toBeVisible();
    await guest.screenshot({ path: "test-results/menu-du-jour/2-carte-client.png" });
  });

  await test.step("l'API refuse le jus un autre jour", async () => {
    const order = api.post("/orders", {
      restaurantSlug: restaurant.slug,
      fulfillment: "PICKUP",
      customerName: "Kossi",
      customerPhone: uniquePhone(),
      acceptTerms: true,
      paymentMethod: "CASH",
      items: [{ menuItemId: juice.id, quantity: 1 }],
    });
    await expect(order).rejects.toThrow(/n'est pas servi maintenant/);
  });
});
