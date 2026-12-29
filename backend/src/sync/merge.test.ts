import { describe, expect, it } from "vitest";
import { compareHlc, createClock, formatHlc, parseHlc } from "./hlc.js";
import { mergeOrderStatus, mergeRestaurant, mergeShared } from "./merge.js";
import { SYNCED_MODELS, policyOf } from "./scope.js";

const h = (ms: number, counter = 0, node = "box_a") => formatHlc({ ms, counter, node });

describe("horloge HLC", () => {
  it("avance même si l'heure de la caisse recule", () => {
    let wall = 1_000;
    const clock = createClock("box_a", () => wall);
    const a = clock.tick();
    wall = 500; // l'horloge de la caisse recule
    const b = clock.tick();
    expect(compareHlc(b, a)).toBe(1);
  });

  it("ne repart pas en arrière après un lot du cloud en avance", () => {
    const clock = createClock("box_a", () => 1_000);
    clock.receive(h(5_000, 2, "cloud"));
    const next = parseHlc(clock.tick());
    expect(next.ms).toBe(5_000);
    expect(next.counter).toBeGreaterThan(2);
  });

  it("se relit tel quel", () => {
    expect(parseHlc(h(42, 3, "box_x-1"))).toEqual({ ms: 42, counter: 3, node: "box_x-1" });
  });
});

describe("statut d'une commande", () => {
  it("ne recule jamais, même si les événements arrivent dans le désordre", () => {
    expect(mergeOrderStatus([{ status: "READY", hlc: h(3) }, { status: "PREPARING", hlc: h(2) }, { status: "CONFIRMED", hlc: h(1) }]).status).toBe("READY");
  });

  it("annulée tant que le repas n'est pas parti", () => {
    expect(mergeOrderStatus([{ status: "READY", hlc: h(2) }, { status: "CANCELLED", hlc: h(3) }])).toEqual({ status: "CANCELLED", lateCancel: false });
  });

  it("une annulation tardive ne défait pas une commande servie, elle est signalée", () => {
    expect(mergeOrderStatus([{ status: "DELIVERED", hlc: h(2, 0, "box_a") }, { status: "CANCELLED", hlc: h(3, 0, "cloud") }])).toEqual({ status: "DELIVERED", lateCancel: true });
  });
});

describe("lignes partagées", () => {
  it("la modification la plus récente gagne", () => {
    const local = { hlc: h(10), data: { price: 2500 } };
    const cloud = { hlc: h(9, 0, "cloud"), data: { price: 2000 } };
    expect(mergeShared(local, cloud).data.price).toBe(2500);
  });

  it("la commission reste celle du cloud", () => {
    const local = { hlc: h(10), data: { name: "Chez Ama", commissionRate: 0 } };
    const cloud = { hlc: h(5, 0, "cloud"), data: { name: "Ama", commissionRate: 0.1 } };
    expect(mergeRestaurant(local, cloud).data).toEqual({ name: "Chez Ama", commissionRate: 0.1 });
  });
});

describe("périmètre", () => {
  it("chaque modèle n'apparaît qu'une fois", () => {
    const names = SYNCED_MODELS.map((m) => m.model);
    expect(new Set(names).size).toBe(names.length);
    expect(policyOf("Order")).toBe("ORDER");
    expect(policyOf("Inconnu")).toBeNull();
  });
});
