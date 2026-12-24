import { expect, test, uniquePhone } from "./fixtures";

// Suivi d'une commande et carte avec une offre : la page du serveur et celle du navigateur doivent être identiques.
// Une heure ou une date écrite autrement des deux côtés (« 09:15 PM » puis « 21:15 ») faisait refaire toute la page
// par React, avec une erreur à chaque visite.
test("le suivi d'une commande en attente s'affiche sans erreur de React", async ({ page, api, newRestaurant }) => {
  const restaurant = await newRestaurant();
  const { code } = await api.post<{ code: string }>("/orders", {
    acceptTerms: true,
    restaurantSlug: restaurant.slug,
    customerName: "Afi K.",
    customerPhone: `+228${uniquePhone().replace(/\s/g, "")}`,
    paymentMethod: "CASH",
    fulfillment: "DELIVERY",
    latitude: restaurant.latitude + 0.02,
    longitude: restaurant.longitude + 0.015,
    address: "Bè, près du marché",
    items: [{ menuItemId: restaurant.items[0].id, quantity: 1 }],
  });
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && /hydrat/i.test(m.text()) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/commande/${code}`);
  await expect(page.getByText(/^Arrivée \d{2}:\d{2}$/)).toBeVisible();
  // Boîtes remplies par le navigateur : la page a bien démarré.
  await expect(page.getByText("Suivi partagé : vous voyez l'avancement et le trajet du livreur, sans ses coordonnées.")).toBeVisible();
  expect(errors).toEqual([]);
});
