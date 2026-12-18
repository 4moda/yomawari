import type { DatabaseSync } from "node:sqlite";

/** Additive only within the experimental account schema. Older rows start with an empty revision;
 * every new row and every subsequent rotation gets a fresh revision, including after a relink.
 */
export function ensureSqliteAccountGrantTable(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS account_character_grants (
      character_id INTEGER PRIMARY KEY REFERENCES account_character_claims (character_id),
      character_name TEXT NOT NULL,
      scopes_json TEXT NOT NULL,
      protected_refresh_token TEXT,
      revision TEXT NOT NULL
    )`);
    if (
      !db
        .prepare("PRAGMA table_info(account_character_grants)")
        .all()
        .some((column) => column.name === "revision")
    ) {
      db.exec("ALTER TABLE account_character_grants ADD COLUMN revision TEXT NOT NULL DEFAULT ''");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
