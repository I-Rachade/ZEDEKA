import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { quarterName } from "./places.js";
import { whatsappDelivery } from "./whatsappCatalog.js";

const P = { latitude: 6.2367, longitude: 1.2012 };
const osm = (address: Record<string, string>) => async () => new Response(JSON.stringify({ address }));

describe("quartier d'une position", () => {
  it("lit le quartier d'OpenStreetMap (quartier, puis faubourg…)", async () => {
    expect(await quarterName(P, osm({ suburb: "Agoè Assiyéyé", city: "Lomé" }))).toBe("Agoè Assiyéyé");
    expect(await quarterName(P, osm({ neighbourhood: "Agoè Minamadou", suburb: "Agoè" }))).toBe("Agoè Minamadou");
    expect(await quarterName(P, osm({ city: "Lomé" }))).toBeNull();
  });

  it("service indisponible : notre zone la plus proche, nom court", async () => {
    const prisma = {
      zone: {
        findMany: async () => [
          { name: "Agoè (Assiyéyé, Agoè-Nyivé)", latitude: 6.225, longitude: 1.212 },
          { name: "Adidogomé, Sagbado", latitude: 6.182, longitude: 1.16 },
        ],
      },
    } as unknown as PrismaClient;
    const d = whatsappDelivery(prisma, { postOrder: async () => ({ status: 500, json: {} }), frontendOrigin: "", notifier: {} as never, placeFetcher: async () => new Response("", { status: 503 }) });
    expect(await d.placeName!(P)).toBe("Agoè");
  });
});
