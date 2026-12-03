import { devices } from "@playwright/test";
import { expect, test } from "./fixtures";

// Chaque visite sur le site propose d'installer Zedeka (appli web, sans store), sauf si elle est déjà installée.

const shots = (name: string) => `test-results/install-gate/${name}.png`;
const COOKIES_SEEN = () => localStorage.setItem("zedeka.cookieNotice", "true");

test("téléphone Android : l'écran d'installation s'affiche, « Continuer sur le web » le ferme pour la visite", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL, locale: "fr-FR" });
  await context.addInitScript(COOKIES_SEEN);
  const page = await context.newPage();
  await page.goto("/app");
  const gate = page.getByRole("dialog", { name: "Installez Zedeka" });
  await expect(gate).toBeVisible();
  await expect(gate.getByRole("button", { name: "Installer Zedeka" })).toBeVisible();
  await expect.poll(() => gate.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: shots("android") });

  // Sans fenêtre d'installation du navigateur : la marche à suivre s'affiche.
  await gate.getByRole("button", { name: "Installer Zedeka" }).click();
  await expect(gate.getByText("Installer l'application")).toBeVisible();

  await gate.getByRole("button", { name: "Continuer sur le web" }).click();
  await expect(gate).toBeHidden();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Installez Zedeka" })).toBeHidden();
  await page.screenshot({ path: shots("deja-installee") });
  await context.close();
});

test("iPhone : les trois étapes Safari sont montrées", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...devices["iPhone 13"], baseURL, locale: "fr-FR" });
  await context.addInitScript(COOKIES_SEEN);
  const page = await context.newPage();
  await page.goto("/");
  const gate = page.getByRole("dialog", { name: "Installez Zedeka" });
  await expect(gate.getByText("Choisissez « Sur l'écran d'accueil »")).toBeVisible();
  await expect(gate.getByRole("button", { name: "Continuer sur le web" })).toBeInViewport();
  await expect.poll(() => gate.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: shots("iphone") });
  await context.close();
});

test("déjà installée sur ce téléphone : plus d'écran d'installation", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL, locale: "fr-FR" });
  await context.addInitScript(() => {
    localStorage.setItem("zedeka.cookieNotice", "true");
    localStorage.setItem("zedeka.installed", "true");
  });
  const page = await context.newPage();
  await page.goto("/app");
  await expect(page.locator("#contenu")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Installez Zedeka" })).toBeHidden();
  await page.screenshot({ path: shots("deja-installee") });
  await context.close();
});
