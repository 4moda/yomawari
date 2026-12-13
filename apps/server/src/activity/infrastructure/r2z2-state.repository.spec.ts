import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { R2z2StateRepository } from "./r2z2-state.repository";

const folder = mkdtempSync(join(tmpdir(), "yomawari-r2z2-"));

afterAll(() => {
  // The connections stay open until the process ends; Windows may still hold the file.
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Left in the temporary folder.
  }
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

    const second = new R2z2StateRepository(path);

    expect(second.position()).toEqual(position);
    expect(second.blockedUntilMs()).toBe(5000);
    expect(second.sequenceAskedMs()).toBe(100);
    expect(second.missesSince(0)).toEqual([70]);
    expect(second.killsSince(0)).toEqual(["old", "republished"]);
    expect(second.killsSince(250)).toEqual(["republished"]);
    second.clearKills();
    expect(first.killsSince(0)).toEqual([]);
  });
});
