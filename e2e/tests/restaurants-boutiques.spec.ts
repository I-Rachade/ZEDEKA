import { ADMIN_PASSWORD } from "../env.mjs";
import { expect, test } from "./fixtures";

const shots = (name: string) => `test-results/restaurants-boutiques/${name}.png`;

// Au backoffice, un partenaire est soit un restaurant (page Restaurants), soit une boutique (page Boutiques).
test("restaurants et boutiques sont sur deux pages séparées", async ({ actor, admin }) => {
  const id = Date.now().toString(36);
  const resto = await admin.post<{ id: string }>("/admin/restaurants", {
    name: `Maquis Séparé ${id}`, slug: `maquis-separe-${id}`, phone: "90112201", address: "Bè, Lomé", commissionRate: 5,
    kind: "RESTAURANT", latitude: 6.13, longitude: 1.22,
  });
  const shop = await admin.post<{ id: string }>("/admin/restaurants", {
    name: `Boutique Séparée ${id}`, slug: `boutique-separee-${id}`, phone: "90112202", address: "Tokoin, Lomé", commissionRate: 5,
    kind: "SHOP", shopCategory: "mode", latitude: 6.14, longitude: 1.21,
  });
  expect(resto.id && shop.id).toBeTruthy();

  const page = await actor({ desktop: true });
  await page.goto("/admin/connexion#secours");
  await page.getByLabel("Mot de passe").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);

  await page.goto("/admin/restaurants");
  await expect(page.getByRole("heading", { name: "Restaurants" })).toBeVisible();
  await expect(page.getByText(`Maquis Séparé ${id}`)).toBeVisible();
  await expect(page.getByText(`Boutique Séparée ${id}`)).toHaveCount(0);
  // Mis en ligne sans accès : signalé, puisque personne n'y voit les commandes.
  await expect(page.getByText(/restaurants? en ligne ne voi(en)?t pas (leurs|ses) commandes/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: `Maquis Séparé ${id}` }).getByText("Sans accès : à appeler")).toBeVisible();
  await page.getByRole("button", { name: "Voir la liste" }).click();
  await expect(page.getByText(`Maquis Séparé ${id}`)).toBeVisible();
  await page.screenshot({ path: shots("1-restaurants"), fullPage: true });

  await page.goto("/admin/marchands");
  await expect(page.getByRole("heading", { name: "Boutiques (marchands)" })).toBeVisible();
  await expect(page.getByText(`Boutique Séparée ${id}`)).toBeVisible();
  await expect(page.getByText(`Maquis Séparé ${id}`)).toHaveCount(0);
  await page.screenshot({ path: shots("2-boutiques-catalogue"), fullPage: true });

  // Nouvelle boutique : pas de choix du type, seulement la catégorie.
  await page.getByRole("button", { name: "Ajouter une boutique" }).click();
  await expect(page.getByLabel("Type de commerce")).toHaveCount(0);
  await expect(page.getByLabel("Catégorie de la boutique")).toBeVisible();
  await page.screenshot({ path: shots("3-nouvelle-boutique"), fullPage: true });
});
