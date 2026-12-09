// Transforme une ou plusieurs listes du jour (liste-du-jour/AAAA-MM-JJ.md) en requêtes SQL pour la base D1
// (table ProspectVisit, voir src/prospectVisits.ts). Les visites déjà importées sont ignorées (INSERT OR IGNORE) :
// leurs résultats ne sont jamais écrasés. Utilisé par la routine du matin, qui envoie ces requêtes à la base en ligne.
//   npx tsx scripts/liste-du-jour-sql.ts /chemin/2026-12-09.md [...] > import.sql
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { importSql, parseDailyList } from "../src/prospectVisits.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage : npx tsx scripts/liste-du-jour-sql.ts <liste-du-jour.md> [...]");
  process.exit(1);
}
for (const file of files) {
  const name = basename(file);
  const fallback = name.match(/^(\d{4}-\d{2}-\d{2})\.md$/)?.[1];
  const { day, visits } = parseDailyList(readFileSync(file, "utf8"), fallback);
  console.log(`-- ${name} : ${visits.length} visites et relances du ${day}`);
  for (const line of importSql(visits, `liste-du-jour/${day}.md`)) console.log(line);
}
