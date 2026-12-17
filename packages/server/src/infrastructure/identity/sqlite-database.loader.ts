import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createToken } from "../../di/token";

export const SQLITE_DATABASE_TOKEN = createToken<DatabaseSync>("identity.SqliteDatabase");

/**
 * Opens (or creates) the local database file (ADR 0009). Creates its folder first: node:sqlite
 * fails with "unable to open database file" when it is missing. `:memory:` opens no file.
 */
export function openSqliteDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // Wait up to 5 s for another connection's write instead of failing at once.
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}
