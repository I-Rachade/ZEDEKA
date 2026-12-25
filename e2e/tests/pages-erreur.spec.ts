import { expect, test } from "./fixtures";

// Lien mort, QR code retiré ou page qui plante : la personne lit une explication dans sa langue et peut continuer.

const shots = (name: string) => `test-results/pages-erreur/${name}.png`;

test("liens morts : une explication et une suite, au lieu de la page 404 en anglais", async ({ page, context, baseURL }) => {
  await page.goto("/r/restaurant-disparu");
  await expect(page.getByRole("heading", { name: "Commerce introuvable" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Voir les restaurants" })).toHaveAttribute("href", "/app");
  await page.screenshot({ path: shots("restaurant") });

  await page.goto("/commande/ZD-ZZZZ-ZZZZ");
  // Code faux : le formulaire est sur place, code déjà rempli, avec l'aide WhatsApp (écran validé le 25/12).
  await expect(page.getByRole("heading", { name: "Nous ne trouvons pas cette commande" })).toBeVisible();
  await expect(page.getByLabel("Code de la commande")).toHaveValue("ZD-ZZZZ-ZZZZ");
  await expect(page.getByRole("link", { name: "Demander de l'aide sur WhatsApp" })).toHaveAttribute("href", /wa\.me\/22878278744/);

  await page.goto("/t/table-inconnue");
  await expect(page.getByRole("heading", { name: "Ce QR code n'est plus valable" })).toBeVisible();

  // Borne posée dans un restaurant : pas de sortie vers le reste du site.
  await page.goto("/borne/borne-inconnue");
  await expect(page.getByRole("heading", { name: "Ce QR code n'est plus valable" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Voir les restaurants" })).toHaveCount(0);

  await context.addCookies([{ name: "lang", value: "en", url: baseURL! }]);
  await page.goto("/page-qui-n-existe-pas");
  await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();
});

test("page qui plante : un bouton « Réessayer » s'affiche et le plantage est signalé", async ({ page, newRestaurant }) => {
  const restaurant = await newRestaurant();
  // L'affichage des prix échoue dans le navigateur, tant que « cassé » est vrai.
  await page.addInitScript(() => {
    const format = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (this: number, ...args: Parameters<typeof format>) {
      if (!sessionStorage.getItem("repare")) throw new Error("plantage de test");
      return format.apply(this, args);
    };
  });
  const reports: string[] = [];
  await page.route("**/api/client-errors", async (route) => {
    reports.push(route.request().postData() ?? "");
    await route.fulfill({ status: 204 });
  });
  await page.goto(`/r/${restaurant.slug}`);
  await expect(page.getByRole("heading", { name: "La page n'a pas pu s'afficher" })).toBeVisible();
  await expect.poll(() => reports.join()).toContain("plantage de test");
  await page.screenshot({ path: shots("plantage") });

  await page.evaluate(() => sessionStorage.setItem("repare", "1"));
  // dispatchEvent : le panneau d'erreur de `next dev` recouvre la page (absent en ligne).
  await page.getByRole("button", { name: "Réessayer" }).dispatchEvent("click");
  await expect(page.getByRole("button", { name: "Ajouter Riz au poulet" })).toBeVisible();
});
