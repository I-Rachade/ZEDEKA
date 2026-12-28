import { expect, test, uniquePhone } from "./fixtures";

const shots = (name: string) => `test-results/ordre-carte/${name}.png`;

// Ordre de la carte : on remonte la rubrique et les plats les plus commandés (comme burger ou shawarma), on descend
// le reste ; le client voit la carte dans ce nouvel ordre. Même outil pour le gérant et pour l'admin (API).
test("le gérant remonte une rubrique et un plat, le client voit le nouvel ordre", async ({ actor, admin, newRestaurant }) => {
  test.setTimeout(180_000);
  const restaurant = await newRestaurant();
  const owner = await actor();
  await owner.goto("/restaurant/connexion");
  await owner.getByRole("button", { name: "E-mail", exact: true }).click();
  await owner.getByPlaceholder("E-mail").fill(restaurant.email);
  await owner.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await owner.getByRole("button", { name: "Se connecter" }).click();
  await expect(owner).toHaveURL(/\/restaurant$/);
  await owner.goto("/restaurant/carte");

  await owner.getByRole("button", { name: "Changer l'ordre" }).click();
  await owner.getByRole("button", { name: "Tout en haut : Boissons" }).click();
  await owner.getByRole("button", { name: "Monter : Fufu sauce graine" }).click();
  await owner.screenshot({ path: shots("1-ordre"), fullPage: true });
  await owner.getByRole("button", { name: "Enregistrer l'ordre" }).click();
  await expect(owner.getByText("Ordre enregistré.")).toBeVisible();
  const names = await owner.locator("ul.grid > li .p-3 > div > p.font-semibold").allTextContents();
  expect(names).toEqual(["Jus de bissap", "Fufu sauce graine", "Riz au poulet"]);

  const customer = await actor();
  await customer.goto(`/r/${restaurant.slug}`);
  await expect(customer.locator("section[data-category] h2")).toHaveText(["Boissons", "Plats"]);
  await expect(customer.locator('section[data-category="Plats"]')).toContainText(/Fufu sauce graine[\s\S]*Riz au poulet/);

  // Admin : même ordre par l'API, un plat d'un autre restaurant est ignoré.
  const ids = restaurant.items.map((m) => m.id);
  await admin.put(`/admin/restaurants/${restaurant.id}/menu-order`, { ids: [...ids].reverse().concat("inconnu") });
  const back = await admin.get<{ menuItems: { name: string }[] }>(`/admin/restaurants/${restaurant.id}`);
  expect(back.menuItems.map((m) => m.name)).toEqual(["Jus de bissap", "Fufu sauce graine", "Riz au poulet"]);
});

// Plats les plus commandés : dès 3 portions sur 60 jours, le plat apparaît dans la rubrique « Les plus commandés »,
// en tête de la page du restaurant (il reste aussi dans sa rubrique).
test("les plats les plus commandés passent en tête de la page", async ({ actor, api, newRestaurant }) => {
  test.setTimeout(120_000);
  const restaurant = await newRestaurant();
  const bissap = restaurant.items.find((m) => m.name === "Jus de bissap")!;
  await api.post("/orders", {
    acceptTerms: true,
    restaurantSlug: restaurant.slug,
    fulfillment: "PICKUP",
    customerName: "Client Populaire",
    customerPhone: `+228${uniquePhone().replace(/\s/g, "")}`,
    paymentMethod: "CASH",
    items: [{ menuItemId: bissap.id, quantity: 3 }],
  });
  const page = await actor();
  await page.goto(`/r/${restaurant.slug}`);
  await expect(page.locator("section[data-category] h2")).toHaveText(["Les plus commandés", "Plats", "Boissons"]);
  await expect(page.locator('section[data-category="Les plus commandés"]')).toContainText("Jus de bissap");
  await page.screenshot({ path: shots("2-plus-commandes"), fullPage: true });
});
