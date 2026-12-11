import { describe, expect, it } from "vitest";
import { pointFromLink } from "./places.js";

// Test de Rachade, 11/12/2026 à 21 h 49 : lien « https://share.google/5mDZ1S9KUb4RMa4fp » envoyé au robot pour la
// position du destinataire, réponse « Je n'ai pas trouvé de position ». Le robot ne lisait que les coordonnées ;
// il cherche maintenant aussi le nom du lieu, comme le formulaire de l'appli.
describe("robot WhatsApp : lien share.google", () => {
  it("lien qui mène à une recherche Google sans coordonnées : position trouvée par le nom du lieu", async () => {
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://share.google/"))
        return new Response(null, { status: 302, headers: { location: "https://www.google.com/search?q=Pharmacie+La+Main+de+Dieu,+Lom%C3%A9" } });
      if (url.startsWith("https://www.google.com/")) return new Response("<html></html>", { status: 200 });
      return new Response(JSON.stringify([{ lat: "6.1683", lon: "1.2049", name: "Pharmacie La Main de Dieu", display_name: "Pharmacie La Main de Dieu, Lomé, Togo" }]));
    };
    expect(await pointFromLink("https://share.google/5mDZ1S9KUb4RMa4fp", fetcher)).toEqual({ latitude: 6.1683, longitude: 1.2049 });
    expect(calls[0]).toBe("https://share.google/5mDZ1S9KUb4RMa4fp");
    expect(calls.at(-1)).toContain("nominatim.openstreetmap.org");
  });

  it("lien qui mène à la carte : coordonnées lues directement, sans recherche", async () => {
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return new Response(null, { status: 302, headers: { location: "https://www.google.com/maps/place/X/@6.1342,1.2201,17z" } });
    };
    expect(await pointFromLink("Pharmacie https://share.google/AbC123", fetcher)).toEqual({ latitude: 6.1342, longitude: 1.2201 });
    expect(calls).toHaveLength(1);
  });

  it("texte sans lien : rien n'est appelé", async () => {
    const fetcher = async () => {
      throw new Error("pas d'appel");
    };
    expect(await pointFromLink("chez Kossi à Bè", fetcher)).toBeNull();
  });
});
