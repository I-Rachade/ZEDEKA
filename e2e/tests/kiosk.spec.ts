import { expect, test } from "./fixtures";

const shots = (name: string) => `test-results/borne/${name}.png`;
const TABLET = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true, reducedMotion: "reduce" as const, locale: "fr-FR", timezoneId: "Africa/Lome" };

// Borne de commande en libre-service : deux tablettes ouvertes sur le même lien, chacune avec son nom. Le client
// choisit sur place, ajoute un plat, accepte la boisson proposée, applique un code promo du restaurant et valide :
// il reçoit un numéro d'appel commun aux deux bornes, et la commande garde le nom de la borne qui l'a prise.
test("borne : bornes nommées, suggestions, code promo, numéro partagé", async ({ browser, baseURL, admin, api, actor, newRestaurant, restaurantApi }) => {
  test.setTimeout(300_000);
  const restaurant = await newRestaurant();
  await admin.post(`/admin/restaurants/${restaurant.id}/items`, { category: "Desserts", name: "Beignets sucrés", price: 1000, sortOrder: 5 });
  const full = await admin.get(`/admin/restaurants/${restaurant.id}`);
  await admin.patch(`/admin/restaurants/${restaurant.id}`, { ...pick(full), kioskEnabled: true });
  const panel = await restaurantApi(restaurant);
  const { token } = await panel.post<{ token: string }>("/restaurant/kiosk");
  expect(token).toMatch(/^k/);
  const code = `BORNE${Date.now().toString(36).slice(-4).toUpperCase()}`;
  await admin.post("/admin/promos", { code, title: "-10 % à la borne", kind: "PERCENT", value: 10, minSubtotal: 0, restaurantId: restaurant.id, payer: "RESTAURANT", perCustomer: 0 });

  const open = async () => {
    const context = await browser.newContext({ ...TABLET, baseURL });
    await context.addInitScript(() => {
      localStorage.setItem("zedeka.cookieNotice", "true");
      sessionStorage.setItem("zedeka.installGate", "true");
    });
    const page = await context.newPage();
    await page.goto(`/borne/${token}`);
    return page;
  };

  const second = await open();
  await second.getByRole("button", { name: "Enregistrer et ouvrir la borne" }).click();
  await expect(second.getByText("Touchez pour commander")).toBeVisible();

  const kiosk = await open();
  await test.step("la tablette demande son nom au premier lancement", async () => {
    await expect(kiosk.getByRole("heading", { name: "Comment s'appelle cette borne ?" })).toBeVisible();
    await kiosk.getByRole("button", { name: "Entrée", exact: true }).click();
    await kiosk.screenshot({ path: shots("00-nommer-la-borne") });
    await kiosk.getByRole("button", { name: "Enregistrer et ouvrir la borne" }).click();
  });

  await test.step("accueil, sur place, carte", async () => {
    await expect(kiosk.getByText("Touchez pour commander")).toBeVisible();
    await kiosk.screenshot({ path: shots("01-accueil") });
    await kiosk.getByText("Touchez pour commander").click();
    await expect(kiosk.getByRole("heading", { name: "Où mangez-vous ?" })).toBeVisible();
    await kiosk.screenshot({ path: shots("02-sur-place") });
    await kiosk.getByRole("button", { name: /Sur place/ }).click();
    await expect(kiosk.getByRole("button", { name: "Voir ma commande →" })).toBeDisabled();
    await kiosk.screenshot({ path: shots("03-carte") });
  });

  await test.step("le plat ajouté, la borne propose boisson et dessert", async () => {
    await kiosk.getByRole("button", { name: `Ajouter ${restaurant.items[0].name}` }).click();
    await expect(kiosk.getByRole("heading", { name: "Complétez votre repas ?" })).toBeVisible();
    await kiosk.screenshot({ path: shots("06-suggestions") });
    await kiosk.getByRole("button", { name: "Composer" }).click();
    await expect(kiosk.getByRole("heading", { name: "Choisissez votre boisson" })).toBeVisible();
    await kiosk.getByRole("button", { name: /Jus de bissap/ }).click();
    await kiosk.screenshot({ path: shots("05-composer-le-menu") });
    await kiosk.getByRole("button", { name: /Suivant/ }).click();
    await expect(kiosk.getByRole("heading", { name: "Choisissez votre dessert" })).toBeVisible();
    await kiosk.getByRole("button", { name: "Passer" }).click();
    await expect(kiosk.getByText("2 articles · Sur place")).toBeVisible();
  });

  await test.step("récapitulatif avec code promo tapé", async () => {
    await kiosk.getByRole("button", { name: "Voir ma commande →" }).click();
    await kiosk.getByPlaceholder("Tapez votre code").fill(code);
    await kiosk.getByRole("button", { name: "Valider", exact: true }).click();
    await expect(kiosk.getByText(/Code accepté/)).toBeVisible();
    await kiosk.getByPlaceholder("Ex. Kofi").fill("Afi");
    await kiosk.screenshot({ path: shots("07-recapitulatif-promo") });
  });

  let number = 0;
  await test.step("numéro d'appel, puis retour à l'accueil", async () => {
    await kiosk.getByRole("button", { name: "Valider · je paie au comptoir" }).click();
    await expect(kiosk.getByRole("heading", { name: "Merci ! Commande envoyée en cuisine" })).toBeVisible();
    number = Number(await kiosk.locator("p.tabular-nums").first().textContent());
    expect(number).toBe(1);
    await kiosk.screenshot({ path: shots("09-numero-et-bon") });
    await kiosk.getByRole("button", { name: /Terminer/ }).click();
    await expect(kiosk.getByText("Touchez pour commander")).toBeVisible();
  });

  await test.step("l'espace restaurant voit les deux bornes et qui a pris la commande", async () => {
    const devices = await panel.get<{ name: string; number: number; ordersToday: number; online: boolean }[]>("/restaurant/kiosk/devices");
    expect(devices.map((d) => [d.number, d.name, d.ordersToday, d.online])).toEqual([
      [1, "Borne 1", 0, true],
      [2, "Entrée", 1, true],
    ]);
    const orders = await panel.get<{ kioskNumber: number; kioskDeviceName: string; total: number }[]>("/restaurant/kiosk/orders");
    const subtotal = restaurant.items[0].price + 500;
    expect(orders[0]).toMatchObject({ kioskNumber: 1, kioskDeviceName: "Borne 2 · Entrée", total: subtotal - Math.round(subtotal / 10) });
  });

  await test.step("l'autre borne continue la numérotation", async () => {
    await second.getByText("Touchez pour commander").click();
    await second.getByRole("button", { name: /À emporter/ }).click();
    await second.getByRole("button", { name: `Ajouter ${restaurant.items[1].name}` }).click();
    await second.getByRole("button", { name: "Non merci, continuer" }).click();
    await second.getByRole("button", { name: "Voir ma commande →" }).click();
    await second.getByRole("button", { name: "Valider · je paie au comptoir" }).click();
    await expect(second.getByRole("heading", { name: "Merci ! Commande envoyée en cuisine" })).toBeVisible();
    await expect(second.locator("p.tabular-nums").first()).toHaveText("2");
  });

  await test.step("réglage « en cuisine après paiement » : annoncée, à encaisser avant d'être acceptée", async () => {
    await panel.patch("/restaurant/kiosk", { payFirst: true });
    await second.reload();
    await second.getByText("Touchez pour commander").click();
    await second.getByRole("button", { name: /À emporter/ }).click();
    await second.getByRole("button", { name: `Ajouter ${restaurant.items[1].name}` }).click();
    await second.getByRole("button", { name: "Non merci, continuer" }).click();
    await second.getByRole("button", { name: "Voir ma commande →" }).click();
    await second.getByRole("button", { name: "Valider · je paie au comptoir" }).click();
    await expect(second.getByRole("heading", { name: "Merci ! Payez au comptoir pour lancer la préparation" })).toBeVisible();
    await second.screenshot({ path: shots("20-payer-avant-cuisine") });

    const screen = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce", locale: "fr-FR", timezoneId: "Africa/Lome", baseURL });
    const tv = await screen.newPage();
    await tv.goto(`/borne/${token}/ecran`);
    await expect(tv.getByRole("heading", { name: "À payer au comptoir" })).toBeVisible();
    await expect(tv.locator("section").first()).toContainText("3");
    await tv.screenshot({ path: shots("21-ecran-client-a-payer") });

    // Espace restaurant : le bouton d'acceptation devient « Encaissé … · accepter ».
    const login = await api.post<{ token: string }>("/restaurant/login", { email: restaurant.email, password: restaurant.password });
    const owner = await actor({ desktop: true });
    await owner.goto("/restaurant/connexion");
    await owner.evaluate((v) => localStorage.setItem("zedeka-restaurant-token", v), login.token);
    await owner.goto("/restaurant/commandes");
    await expect(owner.getByRole("button", { name: /Encaissé .* · accepter/ }).first()).toBeVisible();
    await owner.screenshot({ path: shots("23-restaurant-encaisse-accepter") });

    const active = await panel.get<{ id: string; kioskNumber: number | null; payBeforeKitchen?: boolean }[]>("/restaurant/orders?active=1");
    const third = active.find((o) => o.kioskNumber === 3)!;
    expect(third.payBeforeKitchen).toBe(true);
    await expect(panel.post(`/restaurant/orders/${third.id}/status`, { status: "PREPARING", prepMinutes: 15 })).rejects.toThrow(/Encaissez d'abord/);
    await panel.post(`/restaurant/orders/${third.id}/status`, { status: "PREPARING", prepMinutes: 15, collected: true });
    const first = active.find((o) => o.kioskNumber === 1)!;
    // Réglage lu au moment d'accepter : la commande n° 1, encore en attente, doit aussi être encaissée.
    await panel.post(`/restaurant/orders/${first.id}/status`, { status: "PREPARING", prepMinutes: 15, collected: true });
    await panel.post(`/restaurant/orders/${first.id}/status`, { status: "READY" });
    await expect(tv.locator("section").nth(2)).toContainText("1", { timeout: 15_000 });
    await expect(tv.locator("section").nth(1)).toContainText("3");
    await tv.screenshot({ path: shots("22-ecran-client") });
    for (const o of active.filter((x) => x.kioskNumber === 2)) await panel.post(`/restaurant/orders/${o.id}/status`, { status: "PREPARING", prepMinutes: 15, collected: true });
    await owner.goto("/restaurant/tables");
    await owner.getByText("Quand la commande de la borne part-elle en cuisine ?").scrollIntoViewIfNeeded();
    await owner.screenshot({ path: shots("25-reglage-borne") });
    await screen.close();
  });

});

// Champs de la fiche restaurant renvoyés à la modification (le reste garde sa valeur par défaut).
function pick(r: Record<string, unknown>) {
  const keys = ["slug", "name", "phone", "address", "zoneId", "latitude", "longitude", "plan"];
  return Object.fromEntries(keys.filter((k) => r[k] !== undefined && r[k] !== null).map((k) => [k, r[k]]));
}
