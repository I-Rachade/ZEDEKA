import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";

// Module B étape 1 (plan 2027) : le gérant saisit NIF et RCCM (imprimés sur ses bons), puis télécharge les ventes du
// mois en CSV pour son comptable.
test("mentions légales du commerce et export des ventes du mois", async ({ actor, admin, newRestaurant }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();
  await admin.patch(`/admin/restaurants/${restaurant.id}`, { counterEnabled: true });

  const page = await actor({ desktop: true });
  await page.goto("/restaurant/connexion");
  await page.getByRole("button", { name: "E-mail", exact: true }).click();
  await page.getByPlaceholder("E-mail").fill(restaurant.email);
  await page.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/restaurant$/);

  await test.step("le gérant saisit NIF et RCCM", async () => {
    await page.goto("/restaurant/reglages");
    await page.getByLabel("NIF").fill("1000123456");
    await page.getByLabel("RCCM").fill("TG-LOM 2026 B 1234");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText("Enregistré")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("NIF")).toHaveValue("1000123456");
    await expect(page.getByLabel("RCCM")).toHaveValue("TG-LOM 2026 B 1234");
  });

  let code = "";
  await test.step("une vente au comptoir", async () => {
    await page.goto("/restaurant/caisse/nouvelle");
    await page.getByTestId("counter-tile").filter({ hasText: "Riz au poulet" }).getByRole("button", { name: /Riz au poulet/ }).click();
    const bar = page.getByRole("button", { name: /Voir le ticket/ });
    if (await bar.isVisible()) await bar.click();
    await page.getByRole("button", { name: /Envoyer en cuisine/ }).click();
    await expect(page.getByText("Commande envoyée en cuisine")).toBeVisible();
    code = (await page.locator("p.font-mono").textContent())?.trim() ?? "";
  });

  await test.step("les ventes du mois se téléchargent en CSV", async () => {
    await page.goto("/restaurant/releves");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Télécharger (CSV)" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^ventes-\d{4}-\d{2}\.csv$/);
    const text = await readFile((await file.path())!, "utf8");
    expect(text).toContain("Date;Heure;Code;Type;Client");
    expect(text).toContain(code);
    expect(text).toContain(";2500;");
  });
});
