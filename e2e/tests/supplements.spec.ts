import { expect, test, uniquePhone } from "./fixtures";

const shots = (name: string) => `test-results/supplements/${name}.png`;

// Suppléments par rubrique, comme sur les grandes applis de livraison : « Suppléments » en haut, puis
// Accompagnement (obligatoire sur ce plat), puis les boissons proposées sur tous les plats. Le client laisse aussi une
// instruction pour la cuisine, qui la reçoit avec le plat.
test("le client choisit ses suppléments par rubrique, l'accompagnement obligatoire et laisse une instruction", async ({ actor, admin, api, newRestaurant }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();
  const riz = restaurant.items.find((m: { name: string }) => m.name === "Riz au poulet")!;
  const fufu = restaurant.items.find((m: { name: string }) => m.name === "Fufu sauce graine")!;
  const add = (a: { name: string; price: number; group?: string; allItems?: boolean }) =>
    admin.post<{ id: string; name: string; group: string | null; allItems: boolean }>(`/admin/restaurants/${restaurant.id}/addons`, a);
  const frites = await add({ name: "Plat de frites", price: 1500, group: "Accompagnement" });
  const alloco = await add({ name: "Alloco", price: 1000, group: "Accompagnement" });
  const coca = await add({ name: "Coca Cola", price: 800, group: "Boissons", allItems: true });
  await add({ name: "Eau P.M", price: 500, group: "Boissons", allItems: true });
  const fromage = await add({ name: "Fromage peulh", price: 300 }); // sans rubrique : « Suppléments »
  expect([coca.allItems, fromage.group]).toEqual([true, null]);
  // Riz au poulet : accompagnement obligatoire et fromage ; les boissons viennent seules (« tous les plats »).
  await admin.put(`/admin/items/${riz.id}/addons`, { addonIds: [frites.id, alloco.id, fromage.id] });
  await admin.patch(`/admin/items/${riz.id}`, { requiredGroups: ["Accompagnement"] });

  const page = await actor();
  await page.goto(`/r/${restaurant.slug}`);
  await page.getByText("Riz au poulet", { exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Riz au poulet" });
  await expect(dialog.locator("legend")).toHaveText([/^Suppléments\s*Facultatif/, /^Accompagnement\s*Obligatoire/, /^Boissons\s*Facultatif/]);
  const addButton = dialog.getByRole("button", { name: /Choisissez : Accompagnement|Ajouter au panier/ });
  await expect(addButton).toBeDisabled();
  await dialog.getByText("Alloco").click();
  await dialog.getByText("Plat de frites").click(); // un seul accompagnement : remplace l'alloco
  await dialog.getByText("Coca Cola").click();
  await dialog.getByPlaceholder(/sans oignon/).fill("Sans oignon, bien cuit");
  await expect(addButton).toBeEnabled();
  await expect(addButton).toContainText("4 800");
  await dialog.screenshot({ path: shots("1-fiche-du-plat") });
  await addButton.click();
  await expect(dialog).toBeHidden();

  // Fufu : rien de coché, mais les boissons « tous les plats » sont là.
  await page.getByText("Fufu sauce graine", { exact: true }).first().click();
  const fufuDialog = page.getByRole("dialog", { name: "Fufu sauce graine" });
  await expect(fufuDialog.locator("legend")).toHaveText([/^Boissons/]);
  await page.keyboard.press("Escape");

  // L'API vérifie aussi : sans accompagnement, refusé ; avec, la cuisine reçoit suppléments et note.
  const order = (addonIds: string[]) =>
    api.post<{ code: string }>("/orders", {
      acceptTerms: true,
      restaurantSlug: restaurant.slug,
      fulfillment: "PICKUP",
      customerName: "Client Suppléments",
      customerPhone: `+228${uniquePhone().replace(/\s/g, "")}`,
      paymentMethod: "CASH",
      items: [
        { menuItemId: riz.id, quantity: 1, addonIds, note: "Sans oignon, bien cuit" },
        { menuItemId: fufu.id, quantity: 1, addonIds: [coca.id] },
      ],
    });
  await expect(order([coca.id])).rejects.toThrow(/Choisissez « Accompagnement »/);
  const { code } = await order([frites.id, coca.id]);
  const seen = await api.get<{ items: { name: string; variantName: string | null; addons: { name: string }[]; unitPrice: number }[] }>(`/orders/${code}`);
  const rizLine = seen.items.find((i) => i.name === "Riz au poulet")!;
  expect(rizLine).toMatchObject({ variantName: "Note : Sans oignon, bien cuit", unitPrice: 4800 });
  expect(rizLine.addons.map((a) => a.name).sort()).toEqual(["Coca Cola", "Plat de frites"]);
  expect(seen.items.find((i) => i.name === "Fufu sauce graine")).toMatchObject({ unitPrice: 2800 });
});

// Back office du restaurant : rubrique, « Tous les plats » et rubrique obligatoire d'un plat.
test("le gérant range ses suppléments et rend l'accompagnement obligatoire", async ({ actor, newRestaurant }) => {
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
  for (const [group, name, price] of [
    ["Accompagnement", "Alloco", "1000"],
    ["Boissons", "Coca Cola", "800"],
  ]) {
    await owner.getByPlaceholder("Rubrique (ex. Boissons)").fill(group);
    await owner.getByPlaceholder(/Supplément \(ex\./).fill(name);
    await owner.getByPlaceholder("Prix FCFA").last().fill(price);
    await owner.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(owner.getByText(`${name} ·`)).toBeVisible();
  }
  await owner.locator("li", { hasText: "Coca Cola ·" }).getByLabel("Tous les plats").click();
  await expect(owner.locator("li", { hasText: "Coca Cola ·" }).getByLabel("Tous les plats")).toBeChecked();

  const row = owner.locator("li", { hasText: "Riz au poulet" }).first();
  await row.getByRole("button", { name: "Options" }).click();
  await row.getByLabel(/Accompagnement · Alloco/).click();
  await expect(row.getByLabel(/Accompagnement · Alloco/)).toBeChecked();
  await expect(row.getByLabel(/Boissons · Coca Cola/)).toBeDisabled();
  // Règles de la rubrique : obligatoire, un seul choix.
  await row.getByLabel("Accompagnement : obligatoire ou facultatif").selectOption("required");
  await row.getByLabel("Accompagnement : un seul choix ou plusieurs").selectOption("single");
  const saved = owner.waitForResponse((r) => r.request().method() === "PATCH" && /\/items\//.test(r.url()) && r.ok());
  await row.getByRole("button", { name: "Enregistrer les règles" }).click();
  await saved;
  await expect(row.getByLabel("Accompagnement : obligatoire ou facultatif")).toHaveValue("required");
  await owner.screenshot({ path: shots("2-back-office"), fullPage: true });

  const customer = await actor();
  await customer.goto(`/r/${restaurant.slug}`);
  await customer.getByText("Riz au poulet", { exact: true }).first().click();
  await expect(customer.getByRole("dialog", { name: "Riz au poulet" }).locator("legend")).toHaveText([/^Accompagnement\s*Obligatoire/, /^Boissons/]);
});
