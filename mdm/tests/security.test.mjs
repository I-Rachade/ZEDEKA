// Tests unitaires des règles de sécurité (sans serveur) : node --test tests/security.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInstallParams, escapeLike, isOwnership, wipeFullAllowed } from "../src/lib/security.ts";

const SHA = "a".repeat(64);

test("propriété : liste fermée", () => {
  assert.ok(isOwnership("entreprise"));
  assert.ok(isOwnership("personnel"));
  for (const v of ["Entreprise", "entreprise ", "", null, undefined, 1, "byod"]) assert.equal(isOwnership(v), false);
});

test("effacement complet : appareil de l'entreprise seulement", () => {
  assert.equal(wipeFullAllowed("entreprise"), true);
  for (const v of ["personnel", null, undefined, "", "ENTREPRISE"]) assert.equal(wipeFullAllowed(v), false);
});

test("LIKE : % _ et \\ échappés", () => {
  assert.equal(escapeLike("%"), "\\%");
  assert.equal(escapeLike("a_b"), "a\\_b");
  assert.equal(escapeLike("c\\d"), "c\\\\d");
  assert.equal(escapeLike("lucas.roux"), "lucas.roux");
});

test("installation : identifiant valide obligatoire", () => {
  assert.ok("error" in checkInstallParams({}));
  assert.ok("error" in checkInstallParams({ identifier: "pasdepoint" }));
  assert.ok("error" in checkInstallParams({ identifier: "com.x; rm -rf" }));
  assert.deepEqual(checkInstallParams({ identifier: "com.exemple.app" }).params.identifier, "com.exemple.app");
});

test("installation : une URL exige https et une empreinte SHA-256", () => {
  assert.match(checkInstallParams({ identifier: "com.a.b", download_url: "https://x.fr/a.apk" }).error, /SHA-256/);
  assert.match(checkInstallParams({ identifier: "com.a.b", download_url: "http://x.fr/a.apk", sha256: SHA }).error, /https/);
  assert.match(checkInstallParams({ identifier: "com.a.b", download_url: "pas une url", sha256: SHA }).error, /invalide/);
  assert.match(checkInstallParams({ identifier: "com.a.b", download_url: "https://x.fr/a.apk", sha256: "abc" }).error, /SHA-256/);
  assert.match(checkInstallParams({ identifier: "com.a.b", download_url: "https://x.fr/a.apk", sha256: "g".repeat(64) }).error, /SHA-256/);
});

test("installation : empreinte normalisée en minuscules, « : » retirés", () => {
  const colons = Array(32).fill("AB").join(":");
  const r = checkInstallParams({ identifier: "com.a.b", download_url: " https://x.fr/a.apk ", sha256: colons, name: "A" });
  assert.equal(r.params.sha256, "ab".repeat(32));
  assert.equal(r.params.download_url, "https://x.fr/a.apk");
  assert.equal(r.params.name, "A");
});

test("installation depuis le magasin : pas d'URL, pas d'empreinte exigée", () => {
  const r = checkInstallParams({ identifier: "com.microsoft.teams" });
  assert.equal(r.params.download_url, null);
  assert.equal(r.params.sha256, null);
});
