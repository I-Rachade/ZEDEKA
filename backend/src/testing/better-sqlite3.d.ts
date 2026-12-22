// Types minimaux de better-sqlite3 (dépendance de @prisma/adapter-better-sqlite3), pour realDb.ts seulement.
declare module "better-sqlite3" {
  export default class Database {
    constructor(filename: string);
    exec(sql: string): this;
    serialize(): Buffer;
    close(): void;
  }
}
