import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

// Règles de l'argent tenues par la base elle-même (PORTEFEUILLE.md §5) : la vraie migration est chargée dans SQLite,
// le moteur de D1. Ces règles tiennent même si le code de l'API a un bogue.
const MIGRATION = readFileSync(new URL("../migrations/0129_portefeuille.sql", import.meta.url), "utf8");

function db() {
  const d = new DatabaseSync(":memory:");
  d.exec(`CREATE TABLE "Settings" ("id" INTEGER PRIMARY KEY); CREATE TABLE "Order" ("id" TEXT PRIMARY KEY); CREATE TABLE "Restaurant" ("id" TEXT PRIMARY KEY, "payoutPhone" TEXT); CREATE TABLE "Merchant" ("id" TEXT PRIMARY KEY, "payoutPhone" TEXT); CREATE TABLE "Driver" ("id" TEXT PRIMARY KEY, "phone" TEXT NOT NULL DEFAULT '');`);
  d.exec(MIGRATION);
  for (const [id, type] of [["c1", "CUSTOMER"], ["r1", "RESTAURANT"], ["m1", "MERCHANT"], ["d1", "DRIVER"]]) {
    d.prepare(`INSERT INTO "Wallet" ("id", "ownerType", "ownerId") VALUES (?, ?, ?)`).run(id, type, `${id}-owner`);
  }
  let n = 0;
  const write = (walletId: string, kind: string, amount: number, heldDelta = 0, key = `k${++n}`, extra: { note?: string; createdBy?: string } = {}) => {
    try {
      d.prepare(`INSERT INTO "WalletEntry" ("id", "walletId", "kind", "amount", "heldDelta", "key", "note", "createdBy") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        `e${++n}`,
        walletId,
        kind,
        amount,
        heldDelta,
        key,
        extra.note ?? null,
        extra.createdBy ?? null,
      );
      return "ok";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const wallet = (id: string) => d.prepare(`SELECT "balance", "held", "frozenAt" FROM "Wallet" WHERE "id" = ?`).get(id) as { balance: number; held: number; frozenAt: string | null };
  const run = (sql: string) => {
    try {
      d.exec(sql);
      return "ok";
    } catch (e) {
      return (e as Error).message;
    }
  };
  return { d, write, wallet, run };
}

describe("portefeuille : règles de la base", () => {
  it("la ligne du journal et le solde changent ensemble ; soldes après le mouvement notés sur la ligne", () => {
    const { d, write, wallet } = db();
    expect(write("c1", "TOPUP", 5000)).toBe("ok");
    expect(write("c1", "PAYMENT", -3000)).toBe("ok");
    expect(wallet("c1")).toMatchObject({ balance: 2000, held: 0 });
    const rows = d.prepare(`SELECT "amount", "balanceAfter", "heldAfter" FROM "WalletEntry" ORDER BY "rowid"`).all();
    expect(rows).toEqual([
      { amount: 5000, balanceAfter: 5000, heldAfter: 0 },
      { amount: -3000, balanceAfter: 2000, heldAfter: 0 },
    ]);
  });

  it("un client ne paie jamais au-delà de son solde", () => {
    const { write, wallet } = db();
    write("c1", "TOPUP", 1000);
    expect(write("c1", "PAYMENT", -1500)).toMatch(/WALLET_INSUFFICIENT/);
    expect(wallet("c1").balance).toBe(1000);
  });

  it("paiements en rafale : le second voit le solde déjà débité et il est refusé", () => {
    const { write, wallet } = db();
    write("c1", "TOPUP", 3000);
    const results = [write("c1", "PAYMENT", -2000), write("c1", "PAYMENT", -2000)];
    expect(results[0]).toBe("ok");
    expect(results[1]).toMatch(/WALLET_INSUFFICIENT/);
    expect(wallet("c1").balance).toBe(1000);
  });

  it("jamais deux fois : même clé refusée, solde inchangé", () => {
    const { write, wallet } = db();
    expect(write("c1", "TOPUP", 500, 0, "TOPUP:t1")).toBe("ok");
    expect(write("c1", "TOPUP", 500, 0, "TOPUP:t1")).toMatch(/UNIQUE/);
    expect(wallet("c1").balance).toBe(500);
  });

  it("part d'un restaurant bloquée jusqu'à la livraison : non retirable, puis retirable après RELEASE", () => {
    const { write, wallet } = db();
    expect(write("r1", "SALE", 3500, 3500)).toBe("ok");
    expect(wallet("r1")).toMatchObject({ balance: 3500, held: 3500 });
    expect(write("r1", "PAYOUT", -1000)).toMatch(/WALLET_INSUFFICIENT/);
    expect(write("r1", "RELEASE", 0, -3500)).toBe("ok");
    expect(write("r1", "PAYOUT", -1000)).toBe("ok");
    expect(wallet("r1")).toMatchObject({ balance: 2500, held: 0 });
  });

  it("annulation : la part bloquée est reprise ; on ne débloque ni ne reprend plus que ce qui est bloqué", () => {
    const { write, wallet } = db();
    write("m1", "SALE", 2000, 2000);
    expect(write("m1", "RELEASE", 0, -2500)).toMatch(/WALLET_HELD|WALLET_INSUFFICIENT/);
    expect(write("m1", "REVERSAL", -2000, -2000)).toBe("ok");
    expect(wallet("m1")).toMatchObject({ balance: 0, held: 0 });
    expect(write("m1", "REVERSAL", -100, -100)).toMatch(/WALLET_HELD|WALLET_INSUFFICIENT/);
  });

  it("chaque titulaire n'a que ses mouvements : pas de retrait pour un client, pas de recharge pour un pro", () => {
    const { write } = db();
    write("c1", "TOPUP", 5000);
    expect(write("c1", "PAYOUT", -1000)).toMatch(/WALLET_KIND/);
    expect(write("r1", "TOPUP", 1000)).toMatch(/WALLET_KIND/);
    expect(write("d1", "SALE", 1000, 1000)).toMatch(/WALLET_KIND/);
    expect(write("c1", "EARNING", 1000)).toMatch(/WALLET_KIND/);
    // Sens imposé : une « recharge » négative ou une vente non bloquée sont refusées.
    expect(write("c1", "TOPUP", -100)).toMatch(/WALLET_KIND/);
    expect(write("r1", "SALE", 1000, 0)).toMatch(/WALLET_KIND/);
  });

  it("correction : motif et auteur obligatoires", () => {
    const { write, wallet } = db();
    expect(write("c1", "ADJUST", 1000)).toMatch(/WALLET_KIND/);
    expect(write("c1", "ADJUST", 1000, 0, "a1", { note: "ok", createdBy: "Rachade" })).toMatch(/WALLET_KIND/);
    expect(write("c1", "ADJUST", 1000, 0, "a2", { note: "Geste commercial", createdBy: "Rachade" })).toBe("ok");
    expect(wallet("c1").balance).toBe(1000);
  });

  it("solde gelé : ni recharge, ni paiement, ni retrait ; un remboursement reste possible", () => {
    const { write, wallet, run } = db();
    write("c1", "TOPUP", 2000);
    run(`UPDATE "Wallet" SET "frozenAt" = CURRENT_TIMESTAMP, "frozenReason" = 'Contrôle' WHERE "id" = 'c1'`);
    expect(write("c1", "PAYMENT", -500)).toMatch(/WALLET_FROZEN/);
    expect(write("c1", "TOPUP", 500)).toMatch(/WALLET_FROZEN/);
    expect(write("c1", "REFUND", 500)).toBe("ok");
    expect(wallet("c1").balance).toBe(2500);
  });

  it("journal en ajout seul : ni modification ni suppression", () => {
    const { write, run, wallet } = db();
    write("c1", "TOPUP", 2000);
    expect(run(`UPDATE "WalletEntry" SET "amount" = 999999`)).toMatch(/WALLET_LEDGER_APPEND_ONLY/);
    expect(run(`UPDATE "WalletEntry" SET "balanceAfter" = 0`)).toMatch(/WALLET_LEDGER_APPEND_ONLY/);
    expect(run(`DELETE FROM "WalletEntry"`)).toMatch(/WALLET_LEDGER_APPEND_ONLY/);
    expect(wallet("c1").balance).toBe(2000);
  });

  it("dernier recours : un solde ne devient jamais négatif, même par une écriture directe", () => {
    const { run } = db();
    expect(run(`UPDATE "Wallet" SET "balance" = -1 WHERE "id" = 'c1'`)).toMatch(/CHECK/);
    expect(run(`UPDATE "Wallet" SET "held" = 10 WHERE "id" = 'r1'`)).toMatch(/CHECK/);
  });

  it("un solde ne change pas de titulaire et n'est jamais effacé ; un seul solde par titulaire", () => {
    const { run } = db();
    expect(run(`UPDATE "Wallet" SET "ownerId" = 'autre' WHERE "id" = 'c1'`)).toMatch(/WALLET_OWNER_FIXED/);
    expect(run(`DELETE FROM "Wallet" WHERE "id" = 'c1'`)).toMatch(/WALLET_NO_DELETE/);
    expect(run(`INSERT INTO "Wallet" ("id", "ownerType", "ownerId") VALUES ('c2', 'CUSTOMER', 'c1-owner')`)).toMatch(/UNIQUE/);
  });

  it("ligne pour un solde inconnu refusée", () => {
    const { write } = db();
    expect(write("inconnu", "TOPUP", 100)).toMatch(/WALLET_MISSING/);
  });
});
