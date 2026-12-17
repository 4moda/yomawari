import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteDatabase } from "./sqlite-database.loader";

describe("openSqliteDatabase", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("creates the missing folders and the file, and waits 5 s for a busy database", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "var", "deeper", "test.sqlite");

    const db = openSqliteDatabase(path);
    const timeout = db.prepare("PRAGMA busy_timeout").get();
    db.close();

    expect(existsSync(path)).toBe(true);
    expect(timeout).toEqual({ timeout: 5000 });
  });

  it("opens an in-memory database without a file", () => {
    const db = openSqliteDatabase(":memory:");

    expect(db.prepare("SELECT 1 AS one").get()).toEqual({ one: 1 });
    db.close();
  });
});
