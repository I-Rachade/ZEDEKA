// Construit le paquet du serveur local (dossier serveur-local/dist/zedeka-serveur), prêt à copier sur l'ordinateur
// du restaurant. À lancer sur le même système que la cible (Windows pour un PC Windows, Mac pour un Mac) : better-sqlite3 et Prisma
// contiennent du code natif propre au système.
//
//   cd backend && npm ci && cd ../frontend && npm ci && cd ..
//   node serveur-local/construire.mjs
//
// Contenu :
//   app/box.mjs        serveur local (API + temps réel + impression + sauvegardes), un seul fichier
//   app/migrations/    schéma de la base (les mêmes migrations que le cloud)
//   app/node_modules/  Prisma et SQLite seulement
//   site/              site Zedeka (Next.js autonome)
//   demarrer.cmd / demarrer.sh, INSTALLER.cmd + installer-windows.ps1 (Windows), INSTALLER.command + installer-mac.sh (Mac),
//   LISEZMOI.txt
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "backend");
const frontend = join(root, "frontend");
const out = join(root, "serveur-local", "dist", "zedeka-serveur");
const run = (cmd, cwd) => {
  console.log(`> ${cmd}`);
  execSync(cmd, { cwd, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
};

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "app"), { recursive: true });

// 1. Serveur local en un seul fichier (sauf Prisma et SQLite, natifs).
const external = ["@prisma/client", ".prisma/client", "better-sqlite3", "@prisma/adapter-better-sqlite3"].map((e) => `--external:${e}`).join(" ");
const banner = "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);";
run(`npx esbuild src/box/node.ts --bundle --platform=node --target=node20 --format=esm ${external} --banner:js="${banner}" --outfile=${JSON.stringify(join(out, "app", "box.mjs"))} --log-level=warning`, backend);
cpSync(join(backend, "migrations"), join(out, "app", "migrations"), { recursive: true });

// 2. Prisma et SQLite, aux mêmes versions que l'API.
const pkg = JSON.parse(readFileSync(join(backend, "package.json"), "utf8"));
const version = (name) => pkg.dependencies[name] ?? pkg.devDependencies[name];
writeFileSync(
  join(out, "app", "package.json"),
  `${JSON.stringify(
    {
      name: "zedeka-serveur",
      private: true,
      type: "module",
      dependencies: {
        "@prisma/client": version("@prisma/client"),
        "@prisma/adapter-better-sqlite3": version("@prisma/adapter-better-sqlite3"),
        prisma: version("prisma"),
      },
    },
    null,
    2,
  )}\n`,
);
mkdirSync(join(out, "app", "prisma"));
cpSync(join(backend, "prisma", "schema.prisma"), join(out, "app", "prisma", "schema.prisma"));
run("npm install --omit=dev --no-audit --no-fund", join(out, "app"));
run("npx prisma generate --schema prisma/schema.prisma", join(out, "app"));
run("npm uninstall prisma --no-audit --no-fund", join(out, "app"));

// 3. Site Zedeka autonome.
process.env.ZEDEKA_BOX = "1";
run("npx next build", frontend);
const standalone = join(frontend, ".next", "standalone");
if (!existsSync(join(standalone, "server.js"))) throw new Error("Construction du site sans ZEDEKA_BOX=1 : pas de .next/standalone");
cpSync(standalone, join(out, "site"), { recursive: true });
cpSync(join(frontend, ".next", "static"), join(out, "site", ".next", "static"), { recursive: true });
cpSync(join(frontend, "public"), join(out, "site", "public"), { recursive: true });

// 4. Scripts de lancement et d'installation.
// Windows : INSTALLER.cmd. Mac : INSTALLER.command (cpSync garde le droit d'exécution des scripts .sh et .command).
const files = ["demarrer.cmd", "demarrer.sh", "INSTALLER.cmd", "installer-windows.ps1", "INSTALLER.command", "installer-mac.sh", "LISEZMOI.txt"];
for (const f of files) cpSync(join(root, "serveur-local", "paquet", f), join(out, f));
console.log(`\nPaquet prêt : ${out}`);
