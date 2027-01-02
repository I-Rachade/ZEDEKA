// Contrôle « migration compatible bleu » (blue-green, DEPLOIEMENT.md > « Retour arrière et blue-green »).
//
// Pendant une mise en ligne, l'ancienne version (bleu) et la nouvelle (vert) utilisent la MÊME base D1. Une migration
// ne doit donc jamais casser l'ancienne version : on ajoute d'abord (tables, colonnes nullables ou avec défaut, index),
// et on ne supprime ou ne renomme qu'une release plus tard, avec l'accord de Rachade.
//
// Ce script lit les migrations ajoutées ou modifiées par rapport à la branche de base et refuse :
//   - DROP TABLE, DROP COLUMN, RENAME (table ou colonne) ;
//   - DELETE FROM et UPDATE … SET (données effacées ou changées en masse) ;
//   - ADD COLUMN … NOT NULL sans DEFAULT ;
//   - la modification d'une migration déjà publiée.
// Une migration de nettoyage validée passe si elle contient la ligne : -- blue-green: valide par Rachade
//
// Usage : node scripts/verifier-migrations.mjs [branche-de-base]   (défaut : origin/claude/project-thread-bkj77u)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const base = process.argv[2] || process.env.BASE_REF || "origin/claude/project-thread-bkj77u";
const OVERRIDE = /--\s*blue-green:\s*valide par Rachade/i;

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const root = git("rev-parse", "--show-toplevel");
const mergeBase = git("merge-base", base, "HEAD");
const changes = git("diff", "--name-status", "--no-renames", mergeBase, "HEAD", "--", "backend/migrations/")
  .split("\n")
  .filter(Boolean)
  .map((line) => line.split("\t"))
  .filter(([, file]) => file.endsWith(".sql"));

const RULES = [
  [/\bDROP\s+TABLE\b/i, "supprime une table (DROP TABLE)"],
  [/\bDROP\s+COLUMN\b/i, "supprime une colonne (DROP COLUMN)"],
  [/\bRENAME\b/i, "renomme une table ou une colonne (RENAME)"],
  [/\bDELETE\s+FROM\b/i, "efface des lignes (DELETE FROM)"],
  [/\bUPDATE\s+["`\w]+\s+SET\b/i, "modifie des lignes existantes (UPDATE … SET)"],
];

function problems(sql) {
  // Commentaires retirés : seul le SQL exécuté compte.
  const code = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const found = RULES.filter(([re]) => re.test(code)).map(([, why]) => why);
  for (const stmt of code.split(";")) {
    if (/\bADD\s+COLUMN\b/i.test(stmt) && /\bNOT\s+NULL\b/i.test(stmt) && !/\bDEFAULT\b/i.test(stmt)) {
      found.push("ajoute une colonne NOT NULL sans DEFAULT");
    }
  }
  return found;
}

let failed = false;
for (const [status, file] of changes) {
  if (status === "D") {
    console.log(`✗ ${file} : migration supprimée (une migration publiée ne s'efface pas).`);
    failed = true;
    continue;
  }
  const sql = readFileSync(`${root}/${file}`, "utf8");
  if (status === "M") {
    console.log(`✗ ${file} : migration déjà publiée modifiée. Écrire une nouvelle migration à la place.`);
    failed = true;
    continue;
  }
  const found = problems(sql);
  if (!found.length) {
    console.log(`✓ ${file} : compatible bleu (ajouts seulement).`);
  } else if (OVERRIDE.test(sql)) {
    console.log(`! ${file} : ${found.join(", ")}. Nettoyage validé par Rachade : autorisé.`);
  } else {
    console.log(`✗ ${file} : ${found.join(", ")}.`);
    failed = true;
  }
}

if (!changes.length) console.log("Aucune migration nouvelle ou modifiée.");
if (failed) {
  console.log(
    "\nMigration à risque : l'ancienne version de l'API utilise encore la même base pendant la mise en ligne.\n" +
      "Faire d'abord un ajout compatible, puis le nettoyage dans une release suivante, avec l'accord de Rachade\n" +
      "(ligne « -- blue-green: valide par Rachade » dans la migration de nettoyage). Voir DEPLOIEMENT.md.",
  );
  process.exit(1);
}
