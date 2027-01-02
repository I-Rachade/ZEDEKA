import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// Captures pour le directeur dans SHOTS (dossier), sinon dans test-results.
const dir = process.env.SHOTS ?? "test-results/serveurs-zones";
const shot = (page: Page, name: string) => page.screenshot({ path: `${dir}/${name}.png` });

// Serveurs et services par zone (28 décembre 2026) : le gérant ajoute un serveur, règle la zone Piscine (service mis
// en avant, grand bouton, serveur Kossi, services), le client de la table 7 demande des glaçons, seul Kossi les voit
// dans « Mes tables » et répond « J'arrive ». Restaurant fermé : plus d'appel, sauf dans une zone ouverte à part. Le
// client qui a scanné le QR code reste sur sa table.
test("serveurs, services et ouverture par zone", async ({ actor, newRestaurant, restaurantApi }) => {
  test.setTimeout(300_000);
  const restaurant = await newRestaurant();
  const api = await restaurantApi(restaurant);

  const tables = await api.post<{ id: string; number: number; token: string }[]>("/restaurant/tables", { count: 10 });
  const token = (n: number) => tables.find((x) => x.number === n)!.token;
  await api.post("/restaurant/tables/zones", { name: "Salle", from: 1, to: 5 });
  let zones = await api.post<{ zones: { id: string; name: string }[] }>("/restaurant/tables/zones", { name: "Piscine", from: 6, to: 10 });
  const zone = (name: string) => zones.zones.find((z) => z.name === name)!.id;
  const kossi = await api.post<{ id: string }>("/restaurant/team", { name: "Kossi", email: `kossi-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveur-2026!", role: "WAITER" });
  const ama = await api.post<{ id: string }>("/restaurant/team", { name: "Ama", email: `ama-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveuse-2026!", role: "WAITER" });
  await api.patch(`/restaurant/tables/zones/${zone("Piscine")}`, { focus: "SERVICE", bellSize: "LARGE", waiterId: kossi.id });
  await api.patch(`/restaurant/tables/zones/${zone("Salle")}`, { bellSize: "MEDIUM", waiterId: ama.id });
  for (const s of [
    { name: "Glaçons", hint: "Un seau de glaçons", icon: "🧊" },
    { name: "Transat", hint: "Installer un transat", icon: "🏖️" },
    { name: "Serviette", hint: "Serviette de bain", icon: "🧺" },
  ])
    zones = await api.post(`/restaurant/tables/zones/${zone("Piscine")}/services`, s);

  const guest = await actor();
  await test.step("table 7, zone Piscine : le service en avant, « votre serveur » sans nom, les services ; pas de retour vers l'accueil", async () => {
    await guest.goto(`/t/${token(7)}`);
    await expect(guest.getByText("Bienvenue à la zone Piscine")).toBeVisible();
    await expect(guest.getByRole("button", { name: "Appeler le serveur" }).first()).toBeVisible();
    await expect(guest.getByText("Votre serveur s'occupe de vous.")).toBeVisible();
    await expect(guest.getByRole("button", { name: /Glaçons/ })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Retour" })).toHaveCount(0);
    await expect(guest.getByRole("link", { name: "Mon espace" })).toHaveCount(0);
    await shot(guest, "1-client-zone-service");
  });

  await test.step("le client demande des glaçons, avec un mot pour le serveur", async () => {
    await guest.getByRole("button", { name: /Glaçons/ }).click();
    const sheet = guest.getByRole("dialog", { name: "Sonner le serveur" });
    await sheet.getByLabel("Un mot pour le serveur ? (facultatif)").fill("pour 4 verres");
    await shot(guest, "2-client-demande-service");
    await sheet.getByRole("button", { name: "Sonner", exact: true }).click();
    await expect(sheet.getByText("Votre serveur est prévenu.")).toBeVisible();
    await sheet.getByRole("button", { name: "Fermer" }).click();
  });

  const waiter = await actor();
  await test.step("Kossi se connecte : « Mes tables », la demande de la table 7 ; il répond « J'arrive »", async () => {
    await waiter.goto("/restaurant/connexion");
    await waiter.getByRole("button", { name: "E-mail", exact: true }).click();
    await waiter.getByPlaceholder("E-mail").fill(`kossi-${restaurant.slug}@e2e.zedeka.tg`);
    await waiter.getByPlaceholder("Mot de passe").fill("Serveur-2026!");
    await waiter.getByRole("button", { name: "Se connecter" }).click();
    await expect(waiter).toHaveURL(/\/restaurant\/mes-tables$/);
    const card = waiter.getByRole("region", { name: "Appels" });
    await expect(card.getByText("Glaçons : pour 4 verres")).toBeVisible();
    await shot(waiter, "3-serveur-mes-tables");
    await card.getByRole("button", { name: "J'arrive" }).click();
    await expect(card.getByRole("button", { name: "Fait" })).toBeVisible();
    // La carte et les commandes ne lui sont pas ouvertes.
    await waiter.goto("/restaurant/carte");
    await expect(waiter).toHaveURL(/\/restaurant\/mes-tables$/);
  });

  await test.step("le client voit « Votre serveur arrive », sans nom", async () => {
    await expect(guest.getByRole("button", { name: "Votre serveur arrive" }).first()).toBeVisible({ timeout: 15_000 });
    await shot(guest, "4-client-kossi-arrive");
  });

  await test.step("le client ne peut pas quitter sa table : l'accueil le ramène ici", async () => {
    await guest.goto("/app");
    await expect(guest).toHaveURL(new RegExp(`/t/${token(7)}$`));
  });

  const salle = await actor();
  await test.step("table 2, zone Salle : la carte en avant, bouton moyen « Appeler votre serveur »", async () => {
    await salle.goto(`/t/${token(2)}`);
    await expect(salle.getByRole("button", { name: "Sonner le serveur" })).toContainText("Appeler votre serveur");
    await shot(salle, "5-client-zone-carte-bouton-moyen");
  });

  const panel = await actor({ desktop: true });
  await test.step("le gérant : réglages de la zone Piscine et équipe", async () => {
    await panel.goto("/restaurant/connexion");
    await panel.getByRole("button", { name: "E-mail", exact: true }).click();
    await panel.getByPlaceholder("E-mail").fill(restaurant.email);
    await panel.getByPlaceholder("Mot de passe").fill(restaurant.password);
    await panel.getByRole("button", { name: "Se connecter" }).click();
    await expect(panel).toHaveURL(/\/restaurant$/);
    await panel.goto("/restaurant/tables");
    const row = panel.locator("li").filter({ hasText: "Piscine" }).filter({ has: panel.getByRole("button", { name: "Service et ouverture" }) });
    await row.getByRole("button", { name: "Service et ouverture" }).click();
    await expect(panel.getByRole("button", { name: "Ajouter un service" })).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: `${dir}/6-gerant-reglages-zone.png`, fullPage: true });
    // Icône d'un service : choisie dans la liste, à l'ajout puis changée après coup (29 décembre 2026).
    await panel.getByRole("button", { name: "Choisir une icône" }).click();
    await shot(panel, "9-gerant-choix-icone");
    await panel.getByRole("group", { name: "Choisir une icône" }).getByRole("button", { name: "🍹" }).click();
    await panel.getByLabel("Service", { exact: true }).fill("Cocktail");
    await panel.getByRole("button", { name: "Ajouter un service" }).click();
    const change = panel.getByRole("button", { name: "Changer l'icône de Cocktail" });
    await expect(change).toHaveText("🍹");
    await change.click();
    await panel.getByRole("group", { name: "Choisir une icône" }).getByRole("button", { name: "🍾" }).click();
    await expect(change).toHaveText("🍾");
    await change.click();
    await panel.getByLabel("Autre icône : collez un emoji").fill("👨‍🍳");
    await expect(change).toHaveText("👨‍🍳");
    // Le gérant charge sa propre image : elle remplace l'emoji, chez lui et chez le client.
    await change.click();
    await panel.getByLabel("Charger mon image").setInputFiles("../frontend/public/categories/boisson.webp");
    await expect(change.locator("img")).toHaveAttribute("src", /\/api\/media\/menu-images\//);
    await change.click();
    await shot(panel, "10-gerant-mon-image");
    await guest.reload();
    const cocktail = guest.getByRole("button", { name: "Cocktail" });
    await cocktail.scrollIntoViewIfNeeded();
    await expect.poll(() => cocktail.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await shot(guest, "11-client-mon-image");
    await panel.goto("/restaurant/equipe");
    await expect(panel.getByText("Zone Piscine")).toBeVisible();
    await shot(panel, "7-gerant-equipe");
  });

  await test.step("restaurant fermé : plus d'appel ; la zone Piscine ouverte à part sonne encore", async () => {
    await api.patch("/restaurant/status", { open: false });
    await salle.reload();
    await expect(salle.getByRole("button", { name: "Sonner le serveur" })).toContainText("Appel indisponible");
    await api.patch(`/restaurant/tables/zones/${zone("Piscine")}`, { openMode: "OPEN", openFor: "1h" });
    const pool = await actor();
    await pool.goto(`/t/${token(8)}`);
    await expect(pool.getByRole("button", { name: "Appeler le serveur" }).first()).toBeEnabled();
    await shot(salle, "8-client-restaurant-ferme");
    await panel.goto("/restaurant/tables");
    await expect(panel.getByText("Ouverte à part · jusqu'à", { exact: false })).toBeVisible();
  });
});
