// Types minimaux de better-sqlite3 (dépendance de @prisma/adapter-better-sqlite3), pour realDb.ts et le serveur local
// (src/box) seulement.
declare module "better-sqlite3" {
  type Statement = { all(...params: unknown[]): unknown[]; run(...params: unknown[]): unknown };
  export default class Database {
    constructor(filename: string);
    exec(sql: string): this;
    serialize(): Buffer;
    close(): void;
    pragma(source: string): unknown;
    prepare(sql: string): Statement;
    backup(destination: string): Promise<unknown>;
    transaction<T extends (...args: never[]) => unknown>(fn: T): T & { immediate: T };
  }
}
