import { expect, test, uniquePhone } from "./fixtures";

const shots = (name: string) => `test-results/supplements/${name}.png`;

// Suppléments par rubrique (Accompagnement, Boissons, Fromage…) et instruction du client pour la cuisine, comme
// sur les grandes applis de livraison : le client voit les rubriques dans la fiche du plat, coche, écrit
// « sans oignon », et la cuisine reçoit le plat avec ses suppléments et la note.
test("le client choisit des suppléments rangés par rubrique et laisse une instruction", async ({ actor, admin, api, newRestaurant }) => {
  test.setTimeout(180_000);
  const restaurant = await newRestaurant();
  const riz = restaurant.items.find((m: { name: string }) => m.name === "Riz au poulet")!;
  const addons = [];
  for (const a of [
    { name: "Plat de frites", price: 1500, group: "Accompagnement" },
    { name: "Eau P.M", price: 500, group: "Boissons" },
    { name: "Coca Cola", price: 800, group: "Boissons" },
    { name: "Fromage peulh", price: 300, group: "" }, // sans rubrique : « Suppléments »
  ]) addons.push(await admin.post<{ id: string; name: string; group: string | null }>(`/admin/restaurants/${restaurant.id}/addons`, a));
  expect(addons.map((a) => a.group)).toEqual(["Accompagnement", "Boissons", "Boissons", null]);
  await admin.put(`/admin/items/${riz.id}/addons`, { addonIds: addons.map((a) => a.id) });

  const page = await actor();
  await page.goto(`/r/${restaurant.slug}`);
  await page.getByText("Riz au poulet", { exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Riz au poulet" });
  await expect(dialog.locator("legend")).toHaveText([/^Accompagnement/, /^Boissons/, /^Suppléments/]);
  await dialog.getByText("Coca Cola").click();
  await dialog.getByText("Plat de frites").click();
  await dialog.getByPlaceholder(/sans oignon/).fill("Sans oignon, bien cuit");
  await expect(dialog.getByRole("button", { name: /Ajouter au panier/ })).toContainText("4 800");
  await dialog.screenshot({ path: shots("1-fiche-du-plat") });
  await dialog.getByRole("button", { name: /Ajouter au panier/ }).click();
  await expect(dialog).toBeHidden();

  // Commande avec les mêmes choix : la cuisine reçoit les suppléments et la note sur la ligne du plat.
  const coca = addons.find((a) => a.name === "Coca Cola")!;
  const frites = addons.find((a) => a.name === "Plat de frites")!;
  const order = await api.post<{ code: string }>("/orders", {
    acceptTerms: true,
    restaurantSlug: restaurant.slug,
    fulfillment: "PICKUP",
    customerName: "Client Suppléments",
    customerPhone: `+228${uniquePhone().replace(/\s/g, "")}`,
    paymentMethod: "CASH",
    items: [{ menuItemId: riz.id, quantity: 1, addonIds: [coca.id, frites.id], note: "Sans oignon, bien cuit" }],
  });
  const seen = await api.get<{ items: { variantName: string | null; addons: { name: string }[]; unitPrice: number }[] }>(`/orders/${order.code}`);
  expect(seen.items[0]).toMatchObject({ variantName: "Note : Sans oignon, bien cuit", unitPrice: 4800 });
  expect(seen.items[0].addons.map((a) => a.name).sort()).toEqual(["Coca Cola", "Plat de frites"]);
});
