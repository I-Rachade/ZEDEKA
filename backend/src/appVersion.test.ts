import { describe, expect, it } from "vitest";
import { DEFAULT_LEVELS, noteVersion, setUpdateLevel, updateLevels, versionInput, versionReport } from "./appVersion";
import { staffMay } from "./team";
import { realDb } from "./testing/realDb";

const phone1 = { deviceId: "dev-aaaa-1111", version: "2.0.1", build: 20001, platform: "android" as const };

describe("versions des applis", () => {
  it("une ligne par appli et par téléphone, mise à jour à chaque ouverture", async () => {
    const prisma = await realDb();
    const koffi = { id: "d1", name: "Koffi Mensah", phone: "+22890112233" };
    const t1 = new Date("2026-12-28T10:00:00Z");
    const t2 = new Date("2026-12-29T08:00:00Z");
    expect(await noteVersion(prisma, "DRIVER", koffi, phone1, t1)).toEqual({ level: "IMPORTANT" });
    await noteVersion(prisma, "DRIVER", koffi, { ...phone1, version: "2.1.0", build: 20100 }, t2);
    // Même téléphone, autre appli : ligne à part.
    await noteVersion(prisma, "CLIENT", { id: "c1", name: "Ama", phone: null }, phone1, t1);
    const rows = await prisma.appInstall.findMany({ orderBy: { app: "asc" } });
    expect(rows.map((r) => [r.app, r.version, r.build])).toEqual([
      ["CLIENT", "2.0.1", 20001],
      ["DRIVER", "2.1.0", 20100],
    ]);
    const driver = rows.find((r) => r.app === "DRIVER")!;
    expect(driver.firstSeenAt.toISOString()).toBe(t1.toISOString());
    expect(driver.lastSeenAt.toISOString()).toBe(t2.toISOString());

    const report = await versionReport(prisma, new Date("2026-12-30T00:00:00Z"));
    expect(report.installs[0]).toMatchObject({ app: "DRIVER", name: "Koffi Mensah", version: "2.1.0" });
    // Plus de 90 jours sans ouverture : hors de la liste.
    expect((await versionReport(prisma, new Date("2027-06-01T00:00:00Z"))).installs).toEqual([]);
  });

  it("message par appli : valeurs par défaut, puis choix de l'équipe", async () => {
    const prisma = await realDb();
    expect(await updateLevels(prisma)).toEqual(DEFAULT_LEVELS);
    expect(DEFAULT_LEVELS.CLIENT).toBe("DISCRET");
    const levels = await setUpdateLevel(prisma, "CLIENT", "IMPORTANT");
    expect(levels.CLIENT).toBe("IMPORTANT");
    expect((await setUpdateLevel(prisma, "CLIENT", "AUCUN")).CLIENT).toBe("AUCUN");
    expect(await noteVersion(prisma, "CLIENT", { id: "c1", name: "Ama", phone: null }, phone1)).toEqual({ level: "AUCUN" });
  });

  it("refuse une version ou un appareil mal formés", () => {
    expect(versionInput.safeParse(phone1).success).toBe(true);
    expect(versionInput.safeParse({ ...phone1, version: "2.1.0<script>" }).success).toBe(false);
    expect(versionInput.safeParse({ ...phone1, deviceId: "court" }).success).toBe(false);
    expect(versionInput.safeParse({ ...phone1, platform: "web" }).success).toBe(false);
  });

  it("toute l'équipe dit sa version ; seul le directeur change le message", () => {
    for (const role of ["DEPUTY", "MANAGER", "DISPATCHER", "HR", "ACCOUNTANT"] as const) expect(staffMay(role, "POST", "/app-version")).toBe(true);
    expect(staffMay("DEPUTY", "GET", "/settings/app-versions")).toBe(true);
    expect(staffMay("DEPUTY", "PUT", "/settings/app-versions")).toBe(false);
    expect(staffMay("DISPATCHER", "GET", "/settings/app-versions")).toBe(false);
    expect(staffMay("DIRECTOR", "PUT", "/settings/app-versions")).toBe(true);
  });
});
