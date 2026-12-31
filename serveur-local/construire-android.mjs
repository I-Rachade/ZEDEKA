// Programme du serveur local pour l'appli Restaurant Android (ServeurLocalService) : le paquet construit par
// construire.mjs, allégé et mis en un fichier zip que l'appli télécharge une fois à l'activation.
//
//   node serveur-local/construire.mjs && node serveur-local/construire-android.mjs
//
// Le code natif (Node.js pour Android, SQLite compilé pour Android) n'est pas ici : il est dans l'APK. On retire donc
// tout le code natif du paquet (.node, moteurs Prisma) et les gros fichiers du site inutiles au restaurant (vidéos,
// tutoriels, APK, photos de la bibliothèque).
import { execSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { adapterDossier, ecrirePolyfill } from "./android/sans-icu.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "serveur-local", "dist", "zedeka-serveur");
const out = join(root, "serveur-local", "dist", "android", "programme");
// Un programme par version de SQLite : l'appli télécharge celui fait pour le SQLite qu'elle contient.
const sqlite = JSON.parse(readFileSync(join(root, "backend", "package-lock.json"), "utf8")).packages["node_modules/better-sqlite3"].version;
const zip = join(root, "serveur-local", "dist", `zedeka-serveur-android-sqlite-${sqlite}.zip`);
if (!existsSync(join(src, "app", "box.mjs"))) throw new Error("Lancer d'abord node serveur-local/construire.mjs");

rmSync(join(root, "serveur-local", "dist", "android"), { recursive: true, force: true });
rmSync(zip, { force: true });
// dereference : pas de liens dans le zip (l'appli le décompresse avec java.util.zip).
cpSync(join(src, "app"), join(out, "app"), { recursive: true, dereference: true });
cpSync(join(src, "site"), join(out, "site"), { recursive: true, dereference: true });

for (const d of ["videos-nouveautes", "tutoriels", "telecharger", "photos-plats"]) rmSync(join(out, "site", "public", d), { recursive: true, force: true });
for (const d of ["prisma", "@prisma/engines", "@prisma/fetch-engine", "effect", "fast-check", "better-sqlite3/deps", "better-sqlite3/src"])
  rmSync(join(out, "app", "node_modules", d), { recursive: true, force: true });
// Prisma : seul le traducteur de requêtes SQLite sert (pas ceux de PostgreSQL, MySQL, SQL Server, CockroachDB).
const runtime = join(out, "app", "node_modules", "@prisma", "client", "runtime");
for (const f of readdirSync(runtime)) if (/\.map$/.test(f) || /query_(compiler|engine)_bg\.(?!sqlite)/.test(f)) rmSync(join(runtime, f));

// Code natif du PC retiré : SQLite vient de l'APK (lien posé par ServeurLocalService), le site n'utilise pas sharp.
let removed = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "@img" || name === "sharp" || (name === "build" && dir.endsWith("better-sqlite3"))) {
        rmSync(p, { recursive: true, force: true });
        removed++;
      } else walk(p);
    } else if (name.endsWith(".node") || /^libquery_engine|^query_engine|^schema-engine/.test(name)) {
      rmSync(p);
      removed++;
    }
  }
};
walk(out);

// Node.js pour Android sans ICU : classes \p{…} remplacées, normalize("NFD") rendu (sans-icu.mjs). Les fichiers du
// navigateur (.next/static, public) ne sont pas touchés : les navigateurs ont ICU.
const adaptes = adapterDossier(out, [join(out, "site", ".next", "static"), join(out, "site", "public")]);
const lettres = ecrirePolyfill(join(out, "app", "sans-icu.cjs"));
console.log(`${adaptes} fichiers adaptés (classes Unicode), ${lettres} lettres accentuées dans sans-icu.cjs`);
writeFileSync(join(out, "VERSION"), `${new Date().toISOString()}\n`);
execSync(`zip -qr -9 ${JSON.stringify(zip)} .`, { cwd: out, stdio: "inherit" });
console.log(`${removed} fichiers natifs retirés. Programme Android : ${zip} (${(statSync(zip).size / 1e6).toFixed(1)} Mo)`);
