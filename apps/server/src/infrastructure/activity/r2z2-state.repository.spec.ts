import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { R2z2StateRepository } from "./r2z2-state.repository";

const folder = mkdtempSync(join(tmpdir(), "yomawari-r2z2-"));

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("R2z2StateRepository", () => {
  it("starts empty", () => {
    const state = new R2z2StateRepository(":memory:");

    expect(state.blockedUntilMs()).toBe(0);
    expect(state.sequenceAskedMs()).toBe(0);
    expect(state.position()).toBeNull();
    expect(state.missesSince(0)).toEqual([]);
    expect(state.killsSince(0)).toEqual([]);
  });

  it("keeps everything for the next one to open the file, creating its folder", () => {
    const path = join(folder, "new", "state.sqlite");
    const first = new R2z2StateRepository(path);
    const position = {
      next: 2,
      older: null,
      olderGaps: 0,
      head: 1,
      oldestMs: 10,
      lastAnswerMs: 20,
      lastAskMs: 30,
      catchingUp: false,
      tipRetryAtMs: 40,
      misses: 1,
      skipped: 0,
    };
    first.savePosition(position);
    first.block(5000);
    first.block(4000); // never shortened
    first.markSequenceAsked(100);
    first.addMiss(10, 0);
    first.addMiss(70, 10); // forgets the one at 10
    first.keepKill(1, 300, "new");
    first.keepKill(2, 200, "old");
    first.keepKill(1, 300, "republished");
    first.close();

    const second = new R2z2StateRepository(path);

    expect(second.position()).toEqual(position);
    expect(second.blockedUntilMs()).toBe(5000);
    expect(second.sequenceAskedMs()).toBe(100);
    expect(second.missesSince(0)).toEqual([70]);
    expect(second.killsSince(0)).toEqual([
      { publishedMs: 200, body: "old" },
      { publishedMs: 300, body: "republished" },
    ]);
    expect(second.killsSince(250)).toEqual([{ publishedMs: 300, body: "republished" }]);
    second.clearKills();
    expect(second.killsSince(0)).toEqual([]);
    second.close();
  });

  it("takes over the kills an older version saved", () => {
    const path = join(folder, "older.sqlite");
    const older = new DatabaseSync(path);
    older.exec(`
      CREATE TABLE kill (id INTEGER PRIMARY KEY, occurred INTEGER NOT NULL, body TEXT NOT NULL);
      INSERT INTO kill VALUES (1, 300, 'saved before');
    `);
    older.close();

    const state = new R2z2StateRepository(path);

    expect(state.killsSince(0)).toEqual([{ publishedMs: 300, body: "saved before" }]);
    state.close();
  });

  it("can be open only once at a time", () => {
    const path = join(folder, "locked.sqlite");
    const first = new R2z2StateRepository(path);

    expect(() => new R2z2StateRepository(path, 0)).toThrow("database is locked");

    first.close();
    new R2z2StateRepository(path, 0).close();
  });

  it("refuses a file that is not a database, and releases it", () => {
    const path = join(folder, "damaged.sqlite");
    writeFileSync(path, "this is not a database, but long enough to be read as one".repeat(10));

    expect(() => new R2z2StateRepository(path, 0)).toThrow("not a database");

    rmSync(path);
    new R2z2StateRepository(path, 0).close();
  });
});
