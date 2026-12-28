import { request as playwrightRequest } from "@playwright/test";
import { API_PORT } from "../env.mjs";
import { expect, test, uniquePhone } from "./fixtures";

// Appel dans l'appli client ↔ livreur (par Internet, WebRTC) : le client appelle depuis le suivi, le livreur décroche
// depuis sa course, la voix passe (micro simulé par Chromium), puis le livreur rappelle et le client refuse.
// Aucun numéro n'est montré dans l'écran d'appel.
const PICKUP = { latitude: 6.13, longitude: 1.22 };
const DROP = { latitude: 6.16, longitude: 1.22 };
const API = `http://localhost:${API_PORT}`;
const SHOTS = process.env.E2E_SHOTS;

// Micro simulé et autorisé d'office.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

test("appel dans l'appli : le client appelle, le livreur décroche, puis le client refuse un rappel", async ({ page, ip, admin, api, newDriver, actor }) => {
  test.setTimeout(180_000);
  const zones = await admin.get<{ id: string }[]>("/admin/zones");
  const categories = await api.get<{ id: string }[]>("/parcel-categories");

  const phone = uniquePhone();
  const ctx = await playwrightRequest.newContext({ extraHTTPHeaders: { "cf-connecting-ip": ip } });
  const { devCode } = await (await ctx.post(`${API}/api/customer/otp/request`, { data: { phone } })).json();
  const login = await (await ctx.post(`${API}/api/customer/otp/verify`, { data: { phone, code: devCode, name: "Afi Lawson", acceptTerms: true } })).json();
  const parcelRes = await ctx.post(`${API}/api/parcels`, {
    headers: { authorization: `Bearer ${login.token}` },
    data: {
      acceptTerms: true,
      zoneId: zones[0].id,
      customerName: "Afi Lawson",
      customerPhone: phone,
      paymentMethod: "CASH",
      pickupAddress: "Bè, Lomé",
      pickupLatitude: PICKUP.latitude,
      pickupLongitude: PICKUP.longitude,
      address: "Adidogomé, Lomé",
      ...DROP,
      recipientName: "Kossi Agbo",
      recipientPhone: uniquePhone(),
      parcelCategoryId: categories[0].id,
      weightKg: 1,
    },
  });
  expect(parcelRes.ok()).toBe(true);
  const { code } = await parcelRes.json();
  await page.addInitScript((s) => localStorage.setItem("zedeka.customer", JSON.stringify(s)), { token: login.token, ...login.customer });

  // Livreur connecté dans son propre navigateur.
  const driver = await newDriver({ online: true });
  const dctx = await playwrightRequest.newContext({ extraHTTPHeaders: { "cf-connecting-ip": ip } });
  const otp = await (await dctx.post(`${API}/api/livreur/otp/request`, { data: { phone: driver.phone } })).json();
  const { token } = await (await dctx.post(`${API}/api/livreur/otp/verify`, { data: { phone: driver.phone, code: otp.devCode } })).json();
  const auth = { authorization: `Bearer ${token}` };

  const list = await admin.get<{ id: string; code: string }[] | { orders: { id: string; code: string }[] }>(`/admin/orders?q=${code}`);
  const orderId = (Array.isArray(list) ? list : list.orders).find((o) => o.code === code)!.id;
  await admin.patch(`/admin/orders/${orderId}`, { driverId: driver.id });
  const cur = await (await dctx.get(`${API}/api/livreur/current`, { headers: auth })).json();
  const offer = cur.offers.find((o: { order: { code: string } }) => o.order.code === code);
  expect((await dctx.post(`${API}/api/livreur/assignments/${offer.id}/accept`, { headers: auth })).ok()).toBe(true);

  const rider = await actor();
  await rider.addInitScript((s) => localStorage.setItem("zedeka.driver", JSON.stringify(s)), { token, name: driver.name, phone: driver.phone });
  await rider.goto(`/livreur/course/${orderId}`);
  const driverFirst = driver.name.split(" ")[0];

  await test.step("le client appelle le livreur dans l'appli, le livreur décroche", async () => {
    await page.goto(`/commande/${code}`);
    const callButton = page.getByRole("button", { name: `Appeler ${driverFirst} dans l'appli` });
    await expect(callButton).toBeVisible();
    // Plus de lien tel: vers le numéro du livreur sur le suivi.
    await expect(page.getByRole("link", { name: `Appeler ${driverFirst}` })).toHaveCount(0);
    await callButton.click();
    const callerScreen = page.getByRole("dialog", { name: `Appel avec ${driverFirst}` });
    await expect(callerScreen.getByText("Ça sonne…")).toBeVisible();

    const incoming = rider.getByRole("dialog", { name: "Appel avec Afi" });
    await expect(incoming.getByText("Appel entrant dans l'appli")).toBeVisible();
    await expect(incoming.getByText(phone.replace(/\D/g, "").slice(-8))).toHaveCount(0);
    if (SHOTS) await rider.screenshot({ path: `${SHOTS}/appel-entrant-livreur.png` });
    await incoming.getByRole("button", { name: "Répondre" }).click();

    // La voix passe : minuteur des deux côtés.
    await expect(incoming.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await expect(callerScreen.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/appel-en-cours-client.png` });

    await incoming.getByRole("button", { name: "Raccrocher" }).click();
    await expect(callerScreen.getByText("Appel terminé")).toBeVisible();
    await expect(page.getByRole("dialog", { name: `Appel avec ${driverFirst}` })).toHaveCount(0, { timeout: 10_000 });
  });

  await test.step("le livreur rappelle l'expéditeur, le client refuse", async () => {
    await rider.getByRole("button", { name: "Appeler l'expéditeur dans l'appli" }).click();
    const incoming = page.getByRole("dialog", { name: `Appel avec ${driverFirst}` });
    await expect(incoming.getByText("Appel entrant dans l'appli")).toBeVisible();
    await incoming.getByRole("button", { name: "Refuser" }).click();
    await expect(rider.getByRole("dialog", { name: "Appel avec Afi" }).getByText("Appel refusé")).toBeVisible();
  });

  await test.step("livreur ailleurs dans l'appli : bandeau « Afi vous appelle », Répondre ouvre la course et décroche", async () => {
    await rider.goto("/livreur");
    await page.getByRole("button", { name: `Appeler ${driverFirst} dans l'appli` }).click();
    const banner = rider.getByRole("alert").filter({ hasText: "Afi vous appelle" });
    await expect(banner).toBeVisible({ timeout: 20_000 });
    if (SHOTS) await rider.screenshot({ path: `${SHOTS}/bandeau-appel-livreur.png` });
    await banner.getByRole("button", { name: "Répondre" }).click();
    await expect(rider).toHaveURL(new RegExp(`/livreur/course/${orderId}`));
    const screen = rider.getByRole("dialog", { name: "Appel avec Afi" });
    await expect(screen.getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("dialog", { name: `Appel avec ${driverFirst}` }).getByText(/^\d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("dialog", { name: `Appel avec ${driverFirst}` }).getByRole("button", { name: "Raccrocher" }).click();
    await expect(screen.getByText("Appel terminé")).toBeVisible();
  });

  await test.step("depuis l'accueil livreur, « Client » appelle dans l'appli (pas l'appli Téléphone)", async () => {
    await rider.goto("/livreur");
    // Fin de l'appel précédent côté serveur avant de rappeler.
    await expect(page.getByRole("dialog", { name: `Appel avec ${driverFirst}` })).toHaveCount(0, { timeout: 10_000 });
    const client = rider.getByRole("button", { name: "Client", exact: true });
    await expect(client).toBeVisible({ timeout: 20_000 });
    await expect(rider.getByRole("link", { name: "Client", exact: true })).toHaveCount(0);
    await client.click();
    await expect(rider.getByRole("dialog", { name: "Appel avec Afi" }).getByText("Ça sonne…")).toBeVisible();
    const incoming = page.getByRole("dialog", { name: `Appel avec ${driverFirst}` });
    await expect(incoming.getByText("Appel entrant dans l'appli")).toBeVisible({ timeout: 20_000 });
    await incoming.getByRole("button", { name: "Refuser" }).click();
    await expect(rider.getByRole("dialog", { name: "Appel avec Afi" }).getByText("Appel refusé")).toBeVisible();
  });

  await ctx.dispose();
  await dctx.dispose();
});
