import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { ADMIN_PASSWORD, API_PORT } from "../env.mjs";

const API = `http://localhost:${API_PORT}`;

// Captures pour le directeur dans SHOTS (dossier), sinon dans test-results.
const dir = process.env.SHOTS ?? "test-results/montres-serveurs";
const shot = (page: Page, name: string) => page.screenshot({ path: `${dir}/${name}.png` });

// Montres des serveurs (29 décembre 2026 ; numérotées par Zedeka le 2 janvier 2027) : Zedeka ajoute une montre
// numérotée pour le restaurant (le module s'allume), le gérant l'attribue à Kossi, la montre s'appaire avec le code à
// 6 chiffres et affiche son numéro, voit l'appel de la table de Kossi et répond « J'arrive » ; le client voit
// « Votre serveur », sans nom.
test("montres des serveurs : module, appairage, attribution, J'arrive au poignet", async ({ actor, admin, newRestaurant, restaurantApi, request }) => {
  test.setTimeout(240_000);
  const restaurant = await newRestaurant();
  const api = await restaurantApi(restaurant);
  const tables = await api.post<{ id: string; number: number; token: string }[]>("/restaurant/tables", { count: 4 });
  const kossi = await api.post<{ id: string }>("/restaurant/team", { name: "Kossi Agbeko", email: `kossi-w-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveur-2026!", role: "WAITER" });
  await api.post("/restaurant/team", { name: "Ama Dzifa", email: `ama-w-${restaurant.slug}@e2e.zedeka.tg`, password: "Serveuse-2026!", role: "WAITER" });
  const { zones } = await api.post<{ zones: { id: string }[] }>("/restaurant/tables/zones", { name: "Terrasse", from: 1, to: 4 });

  const owner = await actor({ desktop: true });
  await owner.goto("/restaurant/connexion");
  await owner.getByRole("button", { name: "E-mail", exact: true }).click();
  await owner.getByPlaceholder("E-mail").fill(restaurant.email);
  await owner.getByPlaceholder("Mot de passe").fill(restaurant.password);
  await owner.getByRole("button", { name: "Se connecter" }).click();
  await expect(owner).toHaveURL(/\/restaurant/);

  let number = 0;
  await test.step("module éteint : pas d'entrée Montres ; Zedeka ajoute une montre numérotée, le module s'allume", async () => {
    await expect(owner.getByRole("link", { name: "Montres des serveurs" })).toHaveCount(0);
    number = (await admin.post<{ number: number }>("/admin/watches", { restaurantId: restaurant.id, owner: "ZEDEKA" })).number;
    expect(number).toBeGreaterThan(0);
    await owner.goto("/restaurant/montres");
    await expect(owner.getByRole("heading", { name: "Montres des serveurs" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Ajouter une montre" })).toHaveCount(0);
  });

  let code = "";
  await test.step("le gérant attribue la montre à Kossi : code à 6 chiffres", async () => {
    await owner.getByRole("combobox").first().selectOption({ label: "Kossi Agbeko" });
    await expect(owner.getByText(`Montre N° ${number}`)).toBeVisible();
    await expect(owner.getByText("· Kossi Agbeko")).toBeVisible();
    // Code d'appairage de la montre (pas le code de sortie du kiosque, aussi en chiffres sur la page).
    const codeText = owner.getByText("Code à taper sur la montre :").locator("span.font-mono");
    await expect(codeText).toHaveText(/^\d{6}$/);
    code = (await codeText.textContent())!;
    await shot(owner, "1-gerant-code-montre");
  });

  await test.step("backoffice Zedeka : les montres numérotées, leur restaurant et leur propriétaire", async () => {
    await admin.post("/admin/watches", { restaurantId: restaurant.id, owner: "RESTAURANT" });
    const boss = await actor({ desktop: true });
    await boss.goto("/admin/connexion#secours");
    await boss.getByLabel("Mot de passe").fill(ADMIN_PASSWORD);
    await boss.getByRole("button", { name: "Se connecter", exact: true }).click();
    await expect(boss).toHaveURL(/\/admin$/);
    await boss.goto("/admin/montres");
    await expect(boss.getByText(`Montre N° ${number}`)).toBeVisible();
    await expect(boss.getByText("Portée par Kossi Agbeko")).toBeVisible();
    await expect(boss.locator("p", { hasText: "Achetée par le restaurant" })).toBeVisible();
    await shot(boss, "0-admin-montres");
  });

  let token = "";
  await test.step("la montre tape le code : appairée, au nom de Kossi", async () => {
    const res = await request.post(`${API}/api/montre/pair`, { data: { code, platform: "WEAR_OS" } });
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    token = body.token;
    expect(body).toMatchObject({ watchName: `N° ${number}`, watchNumber: number, waiterName: "Kossi Agbeko" });
    await owner.reload();
    await expect(owner.getByText("Connectée", { exact: true })).toBeVisible();
    await expect(owner.getByText("Android (Wear OS)")).toBeVisible();
    await shot(owner, "2-gerant-montre-attribuee");
  });

  await test.step("mode kiosque : la montre sort seulement avec le code affiché au gérant", async () => {
    const exitCode = (await owner.getByText("Code de sortie :").locator("span.font-mono").textContent())!;
    expect(exitCode).toMatch(/^\d{6}$/);
    const auth = { authorization: `Bearer ${token}` };
    const wrong = await request.post(`${API}/api/montre/kiosk/exit`, { headers: auth, data: { code: exitCode === "000000" ? "111111" : "000000" } });
    expect(wrong.status()).toBe(403);
    const ok = await request.post(`${API}/api/montre/kiosk/exit`, { headers: auth, data: { code: exitCode } });
    expect(ok.ok()).toBeTruthy();
  });

  await test.step("le client de la table 2 appelle : la montre de Kossi le voit et répond « J'arrive »", async () => {
    const guest = await actor();
    const t2 = tables.find((t) => t.number === 2)!.token;
    await api.patch(`/restaurant/tables/zones/${zones[0].id}`, { waiterId: kossi.id });
    await guest.goto(`/t/${t2}`);
    await request.post(`${API}/api/tables/${t2}/call`, { data: { kind: "BILL", payment: "CASH" } });
    const auth = { authorization: `Bearer ${token}` };
    const calls = await (await request.get(`${API}/api/montre/calls`, { headers: auth })).json();
    expect(calls.calls).toHaveLength(1);
    expect(calls.calls[0]).toMatchObject({ tableNumber: 2, label: "Addition (espèces)", ring: true });
    const ack = await request.post(`${API}/api/montre/calls/${calls.calls[0].id}/ack`, { headers: auth });
    expect(ack.status()).toBe(204);
    await guest.reload();
    await expect(guest.getByText("Votre serveur arrive").first()).toBeVisible();
    await shot(guest, "4-client-votre-serveur-arrive");
    await expect(guest.getByText(/Kossi/)).toHaveCount(0);
  });

  await test.step("la montre passe à Ama : nouvelle attribution sans rappairer", async () => {
    await owner.getByRole("combobox").first().selectOption({ label: "Ama Dzifa" });
    await expect(owner.getByRole("combobox").first()).toHaveValue(/.+/);
    const me = await (await request.get(`${API}/api/montre/me`, { headers: { authorization: `Bearer ${token}` } })).json();
    expect(me.waiterName).toBe("Ama Dzifa");
  });
});
