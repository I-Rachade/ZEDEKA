import { ADMIN_PASSWORD } from "../env.mjs";
import { expect, test } from "./fixtures";

const shots = (name: string) => `test-results/sur-place/${name}.png`;

// Partenaire « sur place seulement » : le directeur le règle dans la fiche du restaurant ; le restaurant disparaît
// de l'appli client et sa page ne permet plus de commander en ligne, mais le client qui scanne une table commande.
test("partenaire sur place seulement : absent en ligne, commande à table possible", async ({ actor, admin, api, newRestaurant }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();

  await test.step("le directeur choisit « Partenaire sur place seulement »", async () => {
    const boss = await actor({ desktop: true });
    await boss.goto("/admin/connexion#secours");
    await boss.getByLabel("Mot de passe").fill(ADMIN_PASSWORD);
    await boss.getByRole("button", { name: "Se connecter", exact: true }).click();
    await expect(boss).toHaveURL(/\/admin$/);
    await boss.goto(`/admin/restaurants/${restaurant.id}`);
    const choice = boss.getByRole("radio", { name: /Partenaire sur place seulement/ });
    await choice.click();
    await expect(choice).toHaveAttribute("aria-checked", "true");
    await choice.scrollIntoViewIfNeeded();
    await boss.screenshot({ path: shots("1-fiche-mode") });
    await boss.getByRole("button", { name: "Enregistrer", exact: true }).first().click();
    await expect(boss.getByText("Enregistré", { exact: true })).toBeVisible();
    await boss.goto("/admin/restaurants");
    await expect(boss.locator("li").filter({ hasText: restaurant.name }).getByText("Sur place seulement")).toBeVisible();
    await boss.screenshot({ path: shots("2-liste-admin") });
  });

  await test.step("absent de la liste des clients, page sans commande en ligne", async () => {
    const list = await api.get<{ slug: string }[]>("/restaurants");
    expect(list.map((r) => r.slug)).not.toContain(restaurant.slug);
    const guest = await actor();
    await guest.goto(`/r/${restaurant.slug}`);
    await expect(guest.getByText("Sur place seulement.")).toBeVisible();
    await expect(guest.getByRole("button", { name: `Ajouter ${restaurant.items[0].name}` })).toHaveCount(0);
    await guest.screenshot({ path: shots("3-page-client") });
  });

  await test.step("le client scanne une table et commande sur place", async () => {
    const [table] = await admin.post<{ token: string }[]>(`/admin/restaurants/${restaurant.id}/tables`, { count: 1 });
    const guest = await actor();
    await guest.goto(`/t/${table.token}`);
    await expect(guest.getByText("Table 1 · sur place")).toBeVisible();
    await expect(guest.getByText("Sur place seulement.")).toHaveCount(0);
    await guest.getByRole("button", { name: `Ajouter ${restaurant.items[0].name}` }).click();
    await guest.screenshot({ path: shots("4-table") });
  });
});
