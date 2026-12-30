import type { Page } from "@playwright/test";
import { expect, test, uniquePhone } from "./fixtures";

const dir = process.env.SHOTS ?? "test-results/cuisine-appel-serveur";
const shot = (page: Page, name: string) => page.screenshot({ path: `${dir}/${name}.png` });

// Plat prêt à table (30 décembre 2026) : sur l'écran cuisine, la commande prête de la table 7 propose « Appeler le
// serveur ». Kossi, le serveur de la table, le voit dans « Mes tables » (et sur sa montre), répond « J'arrive » ; la
// cuisine voit « Kossi arrive ». Une fois servie, l'appel se ferme tout seul.
test("cuisine : appeler le serveur de la table quand le plat est prêt", async ({ actor, api, newRestaurant, restaurantApi }) => {
  test.setTimeout(300_000);
  const restaurant = await newRestaurant({ plan: "PRO" });
  const r = await restaurantApi(restaurant);
  const tables = await r.post<{ number: number; token: string }[]>("/restaurant/tables", { count: 8 });
  const kossi = await r.post<{ id: string }>("/restaurant/team", { name: "Kossi Agbo", email: `kossi-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveur-2026!", role: "WAITER" });
  const zones = await r.post<{ zones: { id: string; name: string }[] }>("/restaurant/tables/zones", { name: "Terrasse", from: 1, to: 8 });
  await r.patch(`/restaurant/tables/zones/${zones.zones[0].id}`, { waiterId: kossi.id });

  const { code } = await api.post<{ code: string }>("/orders", {
    acceptTerms: true,
    restaurantSlug: restaurant.slug,
    customerPhone: `+228${uniquePhone().replace(/\s/g, "")}`,
    paymentMethod: "CASH",
    tableToken: tables[6].token,
    customerName: "Afi",
    items: [{ menuItemId: restaurant.items[0].id, quantity: 2 }],
  });
  const [order] = await r.get<{ id: string }[]>(`/restaurant/orders?q=${code}`);
  await r.post(`/restaurant/orders/${order.id}/status`, { status: "PREPARING", prepMinutes: 10 });
  await r.post(`/restaurant/orders/${order.id}/status`, { status: "READY" });

  const kitchen = await actor({ desktop: true });
  await kitchen.setViewportSize({ width: 1280, height: 800 });
  await kitchen.goto("/restaurant/connexion");
  await kitchen.getByRole("button", { name: "E-mail", exact: true }).click();
  await kitchen.getByPlaceholder("E-mail").fill(restaurant.email);
  await kitchen.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await kitchen.getByRole("button", { name: "Se connecter" }).click();
  await expect(kitchen).toHaveURL(/\/restaurant$/);
  await kitchen.goto("/restaurant/caisse?vue=tableau");
  const card = kitchen.getByTestId("pos-card").filter({ hasText: code });

  await test.step("la commande prête de la table 7 propose « Appeler le serveur »", async () => {
    await expect(kitchen.getByRole("region", { name: "Prêtes" }).getByText(code)).toBeVisible();
    await expect(card.getByRole("button", { name: "Servie à la table 7" })).toBeVisible();
    await shot(kitchen, "1-cuisine-commande-prete");
    await card.getByRole("button", { name: "Appeler le serveur" }).click();
    await expect(card.getByRole("button", { name: "Kossi prévenu(e) · rappeler" })).toBeVisible();
    await shot(kitchen, "2-cuisine-serveur-prevenu");
  });

  const waiter = await actor();
  await test.step("Kossi le voit dans « Mes tables » et répond « J'arrive »", async () => {
    await waiter.goto("/restaurant/connexion");
    await waiter.getByRole("button", { name: "E-mail", exact: true }).click();
    await waiter.getByPlaceholder("E-mail").fill(`kossi-${restaurant.slug}@e2e.zedeka.tg`);
    await waiter.getByPlaceholder("Mot de passe").fill("Serveur-2026!");
    await waiter.getByRole("button", { name: "Se connecter" }).click();
    await expect(waiter).toHaveURL(/\/restaurant\/mes-tables$/);
    const calls = waiter.getByRole("region", { name: "Appels" });
    await expect(calls.getByText(`Plat prêt à servir (${code})`)).toBeVisible();
    await shot(waiter, "3-serveur-plat-pret");
    await calls.getByRole("button", { name: "J'arrive" }).click();
    await expect(calls.getByRole("button", { name: "Fait" })).toBeVisible();
  });

  await test.step("la cuisine voit « Kossi arrive », puis la commande est servie et l'appel se ferme", async () => {
    await expect(card.getByText("Kossi arrive")).toBeVisible({ timeout: 20_000 });
    await shot(kitchen, "4-cuisine-kossi-arrive");
    await card.getByRole("button", { name: "Servie à la table 7" }).click();
    await expect.poll(async () => (await api.get(`/orders/${code}`)).status).toBe("DELIVERED");
    const left = await r.get<{ calls: { kind: string }[] }>("/restaurant/table-calls");
    expect(left.calls.filter((c) => c.kind === "SERVE")).toHaveLength(0);
  });

  await test.step("« Quitter » en haut ferme le mode cuisine, qui ne se rouvre plus tout seul", async () => {
    await shot(kitchen, "5-cuisine-bouton-quitter");
    await kitchen.getByRole("button", { name: "Quitter" }).click();
    await expect(kitchen).toHaveURL(/\/restaurant$/);
    await kitchen.goto("/restaurant");
    await expect(kitchen).toHaveURL(/\/restaurant$/);
    await expect(kitchen.getByRole("button", { name: "Quitter" })).toHaveCount(0);
  });
});
