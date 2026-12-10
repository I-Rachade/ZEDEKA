import { afterEach, describe, expect, it } from "vitest";
import { clearRouteCache } from "./routing.js";
import {
  configureRoadDistance,
  foodRoadKm,
  parcelRoadKm,
  roadKm,
  roadKmFrom,
} from "./roadDistance.js";

// Deux points de Lomé à environ 2,6 km à vol d'oiseau.
const a = { latitude: 6.1319, longitude: 1.2123 };
const b = { latitude: 6.1375, longitude: 1.2352 };

const osrm = (distance: number) => async () =>
  new Response(
    JSON.stringify({
      code: "Ok",
      routes: [
        {
          distance,
          duration: 600,
          geometry: { coordinates: [] },
          legs: [{ steps: [] }],
        },
      ],
    }),
    { status: 200 },
  );

afterEach(() => {
  configureRoadDistance(null);
  clearRouteCache();
});

describe("distance par la route pour le prix", () => {
  it("sans serveur d'itinéraires : ligne droite", async () => {
    expect(await roadKm(a, b)).toBeCloseTo(2.6, 1);
  });

  it("avec serveur : distance de la route, arrondie à 0,1 km", async () => {
    configureRoadDistance({
      routingUrl: "http://osrm",
      routeFetcher: osrm(5_430),
    });
    expect(await roadKm(a, b)).toBe(5.4);
  });

  it("jamais plus courte que la ligne droite", async () => {
    configureRoadDistance({
      routingUrl: "http://osrm",
      routeFetcher: osrm(100),
    });
    expect(await roadKm(a, b)).toBeCloseTo(2.6, 1);
  });

  it("serveur en panne ou sans route : ligne droite, la commande passe", async () => {
    configureRoadDistance({
      routingUrl: "http://osrm",
      routeFetcher: async () => new Response("err", { status: 500 }),
    });
    expect(await roadKm(a, b)).toBeCloseTo(2.6, 1);
    clearRouteCache();
    configureRoadDistance({
      routingUrl: "http://osrm",
      routeFetcher: async () =>
        new Response(JSON.stringify({ code: "NoRoute" }), { status: 400 }),
    });
    expect(await roadKm(a, b)).toBeCloseTo(2.6, 1);
  });

  it("serveur trop lent : ligne droite après le délai", async () => {
    configureRoadDistance({
      routingUrl: "http://osrm",
      routeFetcher: () => new Promise<Response>(() => {}),
      timeoutMs: 50,
    });
    expect(await roadKm(a, b)).toBeCloseTo(2.6, 1);
  });

  it("repas et colis : positions inconnues", async () => {
    configureRoadDistance({
      routingUrl: "http://osrm",
      routeFetcher: osrm(6_000),
    });
    expect(await foodRoadKm({ point: null }, { point: a })).toBeNull();
    expect(await foodRoadKm({ point: null, zone: b }, { point: a })).toBe(6);
    expect(
      await parcelRoadKm(a, { latitude: null, longitude: null }),
    ).toBeNull();
    expect(await parcelRoadKm(a, b)).toBe(6);
  });
});

describe("frais exacts de la liste des restaurants : un seul appel pour tous", () => {
  it("distance par la route vers chaque restaurant, ligne droite si la route manque", async () => {
    const urls: string[] = [];
    configureRoadDistance({
      routeFetcher: async (url) => {
        urls.push(url);
        return new Response(JSON.stringify({ code: "Ok", distances: [[0, 5400, null]] }), { status: 200 });
      },
    });
    const c = { latitude: 6.14, longitude: 1.22 };
    const kms = await roadKmFrom(a, [b, c, null]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("/table/v1/driving/");
    expect(kms[0]).toBe(5.4);
    expect(kms[1]).toBeCloseTo(1.2, 0);
    expect(kms[2]).toBeNull();
  });

  it("sans serveur : ligne droite", async () => {
    const kms = await roadKmFrom(a, [b]);
    expect(kms[0]).toBeCloseTo(2.6, 1);
  });
});
