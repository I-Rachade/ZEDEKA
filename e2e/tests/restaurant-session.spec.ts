import { createHmac } from "node:crypto";
import { ADMIN_SECRET } from "../env.mjs";
import { expect, test } from "./fixtures";

// Tablette du restaurant ouverte toute la journée : la session se prolonge seule ; si elle est fermée en plein
// service, l'écran le dit en grand au lieu de rester en place sans plus sonner.
const HOUR = 3_600_000;
const TOKEN = "zedeka-restaurant-token";

// Jeton de 12 h émis il y a `hours` heures. `l` : heure de connexion, prise maintenant car l'API refuse les sessions
// d'avant le mot de passe du restaurant, créé par ce test.
function agedToken(restaurantId: string, hours: number) {
  const body = Buffer.from(JSON.stringify({ r: "restaurant", s: restaurantId, e: Date.now() + (12 - hours) * HOUR, l: Date.now() })).toString("base64url");
  return `${body}.${createHmac("sha256", ADMIN_SECRET).update(body).digest("base64url")}`;
}

test("la session d'un écran ouvert se prolonge, une session fermée s'affiche en grand", async ({ actor, newRestaurant, restaurantApi }) => {
  test.setTimeout(180_000);
  const restaurant = await newRestaurant();
  const owner = await actor({ desktop: true });
  await owner.goto("/restaurant/connexion");
  const old = agedToken(restaurant.id, 8);
  await owner.evaluate(([k, v]) => localStorage.setItem(k, v), [TOKEN, old]);
  await owner.goto("/restaurant/carte");
  await expect(owner.getByText(restaurant.items[0].name).first()).toBeVisible();
  await expect.poll(() => owner.evaluate((k) => localStorage.getItem(k), TOKEN)).not.toBe(old);

  // « Se déconnecter partout » depuis un autre appareil, pendant que la page Carte est ouverte.
  await (await restaurantApi(restaurant)).post("/restaurant/sessions/logout-all");
  await expect(owner.getByRole("alertdialog", { name: "Cet écran est déconnecté" })).toBeVisible();
  await owner.screenshot({ path: "test-results/session/ecran-deconnecte.png" });
  await owner.getByRole("link", { name: "Se reconnecter" }).click();
  await expect(owner).toHaveURL(/\/restaurant\/connexion$/);

  // Le matin, tablette restée éteinte : directement la connexion, sans sonnerie.
  await owner.evaluate(([k, v]) => localStorage.setItem(k, v), [TOKEN, agedToken(restaurant.id, 13)]);
  await owner.goto("/restaurant/carte");
  await expect(owner).toHaveURL(/\/restaurant\/connexion$/);
});
