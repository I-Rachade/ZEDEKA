import { request as playwrightRequest, type Page } from "@playwright/test";
import { API_PORT } from "../env.mjs";
import { expect, test } from "./fixtures";

// Captures pour le directeur dans SHOTS (dossier), sinon dans test-results.
const dir = process.env.SHOTS ?? "test-results/relance-appels";
const shot = (page: Page, name: string) => page.screenshot({ path: `${dir}/${name}.png` });
const API = `http://localhost:${API_PORT}`;

// Demande sans réponse (28 décembre 2026, écrans validés par Rachade) : le client de la table 7 demande des glaçons,
// Kossi ne répond pas. Délais courts pour le test (1 min les collègues, 2 min le gérant) : Ama, de la même zone, voit
// « Kossi ne répond pas » en renfort et le client « Votre serveur est occupé » ; puis le gérant a l'alerte rouge et envoie
// Ama, qui répond « J'arrive ».
test("demande sans réponse : collègue de zone, puis gérant qui envoie un serveur", async ({ actor, newRestaurant, restaurantApi }) => {
  test.setTimeout(420_000);
  const restaurant = await newRestaurant();
  const api = await restaurantApi(restaurant);
  const cron = await playwrightRequest.newContext();
  const tick = async () => expect((await cron.get(`${API}/cdn-cgi/handler/scheduled`)).ok()).toBe(true);

  const tables = await api.post<{ id: string; number: number; token: string }[]>("/restaurant/tables", { count: 10 });
  const token = (n: number) => tables.find((x) => x.number === n)!.token;
  await api.post("/restaurant/tables/zones", { name: "Salle", from: 1, to: 5 });
  const zones = await api.post<{ zones: { id: string; name: string }[]; tables: { id: string; number: number }[] }>("/restaurant/tables/zones", { name: "Piscine", from: 6, to: 10 });
  const piscine = zones.zones.find((z) => z.name === "Piscine")!.id;
  const kossi = await api.post<{ id: string }>("/restaurant/team", { name: "Kossi", email: `kossi-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveur-2026!", role: "WAITER" });
  const ama = await api.post<{ id: string }>("/restaurant/team", { name: "Ama", email: `ama-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveuse-2026!", role: "WAITER" });
  await api.patch(`/restaurant/tables/zones/${piscine}`, { focus: "SERVICE", waiterId: kossi.id });
  await api.post(`/restaurant/tables/zones/${piscine}/services`, { name: "Glaçons", hint: "Un seau de glaçons", icon: "🧊" });
  // Ama a la table 8 de la Piscine : elle est de la même zone que Kossi.
  const t8 = tables.find((x) => x.number === 8)!;
  await api.patch(`/restaurant/tables/${t8.id}`, { waiterId: ama.id });
  await api.patch("/restaurant/settings", { callHelpMin: 1, callManagerMin: 2, callHelpScope: "ZONE" });

  const login = async (page: Page, email: string, password: string) => {
    await page.goto("/restaurant/connexion");
    await page.getByRole("button", { name: "E-mail", exact: true }).click();
    await page.getByPlaceholder("E-mail").fill(email);
    await page.getByPlaceholder("Mot de passe").fill(password);
    await page.getByRole("button", { name: "Se connecter" }).click();
  };

  const guest = await actor();
  await test.step("le client de la table 7 demande des glaçons", async () => {
    await guest.goto(`/t/${token(7)}`);
    await guest.getByRole("button", { name: /Glaçons/ }).click();
    const sheet = guest.getByRole("dialog", { name: "Sonner le serveur" });
    await sheet.getByRole("button", { name: "Sonner", exact: true }).click();
    await expect(sheet.getByText("Votre serveur est prévenu.")).toBeVisible();
    await sheet.getByRole("button", { name: "Fermer" }).click();
  });

  const waiter = await actor();
  await login(waiter, `ama-${restaurant.slug}@e2e.zedeka.tg`, "Serveuse-2026!");
  await expect(waiter).toHaveURL(/\/restaurant\/mes-tables$/);
  await expect(waiter.getByRole("region", { name: "Renfort demandé" })).toHaveCount(0);

  await test.step("1 min sans réponse : Ama voit « Kossi ne répond pas », le client est rassuré", async () => {
    await waiter.waitForTimeout(62_000);
    await tick();
    const help = waiter.getByRole("region", { name: "Renfort demandé" });
    await expect(help.getByText("Kossi ne répond pas")).toBeVisible({ timeout: 15_000 });
    await expect(help.getByRole("button", { name: "J'y vais à sa place" })).toBeVisible();
    await shot(waiter, "2-collegue-ama");
    await expect(guest.getByText("Votre serveur est occupé.")).toBeVisible({ timeout: 15_000 });
    await shot(guest, "1-client-kossi-occupe");
  });

  const panel = await actor();
  await login(panel, restaurant.email, restaurant.password);
  await expect(panel).toHaveURL(/\/restaurant$/);

  await test.step("2 min : alerte rouge chez le gérant, il envoie Ama", async () => {
    await panel.waitForTimeout(60_000);
    await tick();
    const alert = panel.getByRole("region", { name: "Appels des tables" });
    await expect(alert.getByText(/Attend depuis \d+ min/)).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByText("Le responsable est prévenu.")).toBeVisible({ timeout: 15_000 });
    await alert.getByRole("button", { name: "Envoyer un serveur" }).click();
    await expect(alert.getByRole("button", { name: "Ama" })).toBeVisible();
    await shot(panel, "3-gerant-alerte");
    await alert.getByRole("button", { name: "Ama" }).click();
  });

  await test.step("Ama, envoyée par le gérant, répond « J'arrive » ; le client le voit", async () => {
    const own = waiter.getByRole("region", { name: "Appels" });
    await expect(own.getByText(/Envoyé par/)).toBeVisible({ timeout: 15_000 });
    await own.getByRole("button", { name: "J'arrive" }).click();
    await expect(guest.getByRole("button", { name: "Votre serveur arrive" }).first()).toBeVisible({ timeout: 15_000 });
  });

  await test.step("réglage du gérant", async () => {
    await panel.goto("/restaurant/tables");
    await expect(panel.getByText("Si personne ne répond")).toBeVisible();
    await panel.getByText("Si personne ne répond").scrollIntoViewIfNeeded();
    await shot(panel, "4-reglage-gerant");
  });
});
