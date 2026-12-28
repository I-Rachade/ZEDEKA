import { ADMIN_PASSWORD } from "../env.mjs";
import { expect, test } from "./fixtures";

// Appels directs dans l'appli (src/directCall.ts), validés par Rachade le 28 décembre 2026 :
// l'équipe appelle un livreur, les livreurs salariés s'appellent entre eux, un restaurant appelle Zedeka.
// Micro simulé et autorisé d'office ; aucun numéro dans les écrans d'appel.
const SHOTS = process.env.E2E_SHOTS;
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

test("appels directs : équipe → livreur, salarié → salarié, restaurant → équipe", async ({ actor, api, newDriver, newRestaurant }) => {
  test.setTimeout(240_000);
  const yao = await newDriver({ employment: "STAFF", online: true });
  const kossi = await newDriver({ employment: "STAFF", online: true });
  const restaurant = await newRestaurant();

  const boss = await actor({ desktop: true });
  await boss.goto("/admin/connexion#secours");
  await boss.getByLabel("Mot de passe").fill(ADMIN_PASSWORD);
  await boss.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(boss).toHaveURL(/\/admin$/);

  const asDriver = async (d: { id: string; name: string; phone: string }, token: string) => {
    const p = await actor();
    await p.addInitScript((s) => localStorage.setItem("zedeka.driver", JSON.stringify(s)), { token, name: d.name, phone: d.phone });
    return p;
  };
  const tokenOf = async (d: { phone: string }) => {
    const { devCode } = await api.post<{ devCode: string }>("/livreur/otp/request", { phone: d.phone });
    const { token } = await api.post<{ token: string }>("/livreur/otp/verify", { phone: d.phone, code: devCode });
    return token;
  };
  const yaoApp = await asDriver(yao, await tokenOf(yao));
  const kossiApp = await asDriver(kossi, await tokenOf(kossi));

  // Pages compilées d'avance par next dev : une première compilation pendant l'appel recharge les autres onglets.
  await yaoApp.goto("/livreur/appels");
  await expect(yaoApp.getByText("Appeler Zedeka")).toBeVisible({ timeout: 60_000 });
  await kossiApp.goto("/livreur/appels");
  await expect(kossiApp.getByText("Collègues salariés")).toBeVisible({ timeout: 60_000 });
  await boss.goto("/admin/appels");
  await expect(boss.getByRole("heading", { name: "Appels dans l'appli" })).toBeVisible({ timeout: 60_000 });
  await yaoApp.goto("/livreur");
  await expect(yaoApp.getByRole("link", { name: "Appels" })).toBeVisible({ timeout: 60_000 });
  const warm = await actor({ desktop: true });
  for (const path of ["/restaurant/connexion", "/restaurant", "/restaurant/appels"]) await warm.goto(path);
  // next dev recharge à chaud les onglets ouverts après chaque compilation (et relance leurs effets).
  await boss.waitForTimeout(3000);

  await test.step("l'équipe appelle Yao depuis le back-office ; il répond depuis le bandeau", async () => {
    await yaoApp.goto("/livreur");
    await boss.goto(`/admin/appels?avec=${encodeURIComponent(`driver:${yao.id}`)}&appeler=1`);
    const caller = boss.getByRole("dialog", { name: `Appel avec ${yao.name}` });
    await expect(caller.getByText("Ça sonne…")).toBeVisible({ timeout: 20_000 });

    const banner = yaoApp.getByRole("alert").filter({ hasText: "Équipe Zedeka vous appelle" });
    await expect(banner).toBeVisible({ timeout: 20_000 });
    if (SHOTS) await yaoApp.screenshot({ path: `${SHOTS}/direct-bandeau-livreur.png` });
    await banner.getByRole("button", { name: "Répondre" }).click();
    await expect(yaoApp).toHaveURL(/\/livreur\/appels\?avec=team/);
    const screen = yaoApp.getByRole("dialog", { name: "Appel avec Équipe Zedeka" });
    await expect(screen.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await expect(caller.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await expect(screen.getByText(yao.phone.replace(/\D/g, "").slice(-8))).toHaveCount(0);
    if (SHOTS) await yaoApp.screenshot({ path: `${SHOTS}/direct-appel-en-cours.png` });
    await caller.getByRole("button", { name: "Raccrocher" }).click();
    await expect(screen.getByText("Appel terminé")).toBeVisible();
    // Le journal garde l'appel, avec sa durée.
    await expect(boss.getByRole("cell", { name: "Terminé" }).first()).toBeVisible({ timeout: 20_000 });
  });

  await test.step("Yao appelle son collègue salarié Kossi, qui décroche", async () => {
    await kossiApp.goto("/livreur");
    await yaoApp.goto("/livreur/appels");
    await expect(yaoApp.getByText("Collègues salariés")).toBeVisible();
    if (SHOTS) await yaoApp.screenshot({ path: `${SHOTS}/direct-onglet-appels.png` });
    await yaoApp.getByRole("button", { name: `Appeler ${kossi.name}` }).click();
    const banner = kossiApp.getByRole("alert").filter({ hasText: `${yao.name} vous appelle` });
    await expect(banner).toBeVisible({ timeout: 20_000 });
    await banner.getByRole("button", { name: "Répondre" }).click();
    const screen = kossiApp.getByRole("dialog", { name: `Appel avec ${yao.name}` });
    await expect(screen.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await screen.getByRole("button", { name: "Raccrocher" }).click();
    await expect(yaoApp.getByRole("dialog", { name: `Appel avec ${kossi.name}` }).getByText("Appel terminé")).toBeVisible();
  });

  await test.step("le restaurant appelle Zedeka ; le back-office décroche", async () => {
    const panel = await actor({ desktop: true });
    await panel.goto("/restaurant/connexion");
    await panel.getByRole("button", { name: "E-mail", exact: true }).click();
    await panel.getByPlaceholder("E-mail").fill(restaurant.email);
    await panel.getByPlaceholder("Mot de passe").fill(restaurant.password);
    await panel.getByRole("button", { name: "Se connecter" }).click();
    await expect(panel).toHaveURL(/\/restaurant$/);
    await boss.goto("/admin/appels");
    await panel.goto("/restaurant/appels");
    await panel.getByRole("button", { name: "Appeler Zedeka" }).click();
    const banner = boss.getByRole("alert").filter({ hasText: `${restaurant.name} vous appelle` });
    await expect(banner).toBeVisible({ timeout: 20_000 });
    if (SHOTS) await boss.screenshot({ path: `${SHOTS}/direct-bandeau-admin.png` });
    await banner.getByRole("button", { name: "Répondre" }).click();
    const screen = boss.getByRole("dialog", { name: `Appel avec ${restaurant.name}` });
    await expect(screen.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await screen.getByRole("button", { name: "Raccrocher" }).click();
    await expect(panel.getByRole("dialog", { name: "Appel avec Équipe Zedeka" }).getByText("Appel terminé")).toBeVisible();
  });
});
