import { describe, expect, it } from "vitest";
import { decodePlusCode, findPlusCode } from "./plusCode.js";

const near = (p: { latitude: number; longitude: number } | null, lat: number, lng: number) => {
  expect(p).not.toBeNull();
  expect(Math.abs(p!.latitude - lat)).toBeLessThan(0.0002);
  expect(Math.abs(p!.longitude - lng)).toBeLessThan(0.0002);
};

describe("plus codes (Open Location Code)", () => {
  it("décode un code complet et un code court (exemple de la spécification, Zurich)", () => {
    near(decodePlusCode("8FVC9G8F+6X"), 47.365562, 8.524969);
    near(decodePlusCode("9G8F+6X", { latitude: 47.4, longitude: 8.6 }), 47.365562, 8.524969);
  });

  it("complète un code court de Lomé avec le centre de Lomé", () => {
    const full = decodePlusCode("6FR34635+X2");
    const short = decodePlusCode("Hôtel du Golfe, 4635+X2, Lomé, Togo");
    expect(short).toEqual(full);
    expect(full!.latitude).toBeGreaterThan(6.1);
    expect(full!.latitude).toBeLessThan(6.2);
    expect(full!.longitude).toBeGreaterThan(1.2);
    expect(full!.longitude).toBeLessThan(1.3);
  });

  it("ne prend pas un numéro de téléphone pour un plus code", () => {
    expect(findPlusCode("+228 78 27 87 44")).toBeNull();
    expect(findPlusCode("Marché de Bè")).toBeNull();
    expect(decodePlusCode("Rue 12+3")).toBeNull();
  });
});
