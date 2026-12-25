import { describe, expect, it } from "vitest";
import { checkQuote, QUOTE_TTL_MS, signQuote, type Quote } from "./partnerApi.js";

// Devis de livraison à l'avance (POST /api/partenaires/v1/devis) : signé, propre au partenaire, valable 15 min,
// lié aux deux adresses (à 50 m près) et au poids.
const SECRET = "secret-de-test-0123456789abcdef0123456789";
const now = Date.UTC(2026, 11, 25, 8, 0);
const pickup = { latitude: 6.1475, longitude: 1.2125 };
const dropoff = { latitude: 6.2015, longitude: 1.2125 };
const quote: Quote = { partnerId: "p1", fee: 1000, extraFee: 0, km: 6, zoneId: "z1", pickup, dropoff, weightKg: 2, expiresAt: now + QUOTE_TTL_MS };

describe("devis partenaire", () => {
  const id = signQuote(SECRET, quote);

  it("garde le prix annoncé pour les mêmes adresses", () => {
    const r = checkQuote(SECRET, id, "p1", pickup, dropoff, 2, now + 60_000);
    expect(r).toMatchObject({ ok: true, quote: { fee: 1000, extraFee: 0, km: 6, zoneId: "z1" } });
  });

  it("accepte un point déplacé de quelques mètres et un colis plus léger", () => {
    const r = checkQuote(SECRET, id, "p1", { latitude: pickup.latitude + 0.0002, longitude: pickup.longitude }, dropoff, 1, now);
    expect(r.ok).toBe(true);
  });

  it("refuse un devis expiré", () => {
    expect(checkQuote(SECRET, id, "p1", pickup, dropoff, 2, now + QUOTE_TTL_MS + 1)).toEqual({ ok: false, error: "Devis expiré : demandez un nouveau devis" });
  });

  it("refuse un devis d'un autre partenaire, modifié ou signé avec une autre clé", () => {
    expect(checkQuote(SECRET, id, "p2", pickup, dropoff, 2, now).ok).toBe(false);
    const [body, sig] = id.slice(3).split(".");
    const forged = JSON.parse(Buffer.from(body, "base64url").toString());
    forged.f = 1;
    const tampered = `dq_${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`;
    expect(checkQuote(SECRET, tampered, "p1", pickup, dropoff, 2, now)).toEqual({ ok: false, error: "Devis invalide" });
    expect(checkQuote("autre-secret-0123456789abcdef0123456789", id, "p1", pickup, dropoff, 2, now).ok).toBe(false);
    expect(checkQuote(SECRET, "n'importe quoi", "p1", pickup, dropoff, 2, now).ok).toBe(false);
    expect(checkQuote("", id, "p1", pickup, dropoff, 2, now).ok).toBe(false);
  });

  it("refuse une autre adresse ou un colis plus lourd", () => {
    expect(checkQuote(SECRET, id, "p1", pickup, { latitude: dropoff.latitude + 0.01, longitude: dropoff.longitude }, 2, now)).toMatchObject({ ok: false, error: expect.stringContaining("adresses") });
    expect(checkQuote(SECRET, id, "p1", pickup, dropoff, 3, now)).toMatchObject({ ok: false, error: expect.stringContaining("lourd") });
  });
});
