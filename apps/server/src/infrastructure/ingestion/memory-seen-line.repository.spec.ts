import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { LOG_LINE_MAX_AGE_MS, type LogLine } from "@yomawari/domain/ingestion/log-line.value";
import { MemorySeenLineRepository, SEEN_LINES_PER_OWNER_MAX } from "./memory-seen-line.repository";

const owner = ownerIdForCharacter(toCharacterId(1));
const other = ownerIdForCharacter(toCharacterId(2));
const start = Date.parse("2026-01-02T03:00:00Z");
const line: LogLine = {
  kind: "chat",
  channel: "Sample Intel",
  time: new Date(start),
  speaker: "Scout One",
  text: "AB-123 clr",
  characterId: toCharacterId(1),
};

describe("MemorySeenLineRepository", () => {
  it("takes a line once per owner, whoever's log it is in", async () => {
    const seen = new MemorySeenLineRepository(() => start);

    expect(await seen.addIfNew(owner, line)).toBe(true);
    const fromAlt = { ...line, channel: "sample intel", characterId: toCharacterId(9) };
    expect(await seen.addIfNew(owner, fromAlt)).toBe(false);
    expect(await seen.addIfNew(other, line)).toBe(true);
  });

  it("tells lines apart by time, speaker, text, channel and kind", async () => {
    const seen = new MemorySeenLineRepository(() => start);
    await seen.addIfNew(owner, line);

    for (const changed of [
      { time: new Date(start + 1000) },
      { speaker: "Scout Two" },
      { text: "AB-123 nv" },
      { channel: "Other Intel" },
      { kind: "game" as const },
    ]) {
      expect(await seen.addIfNew(owner, { ...line, ...changed })).toBe(true);
    }
  });

  it("forgets lines that are too old, and the oldest beyond the limit", async () => {
    let now = start;
    const seen = new MemorySeenLineRepository(() => now);
    await seen.addIfNew(owner, line);
    now = start + LOG_LINE_MAX_AGE_MS + 1;
    await seen.addIfNew(owner, { ...line, time: new Date(now) });
    expect(await seen.addIfNew(owner, line)).toBe(true);

    const full = new MemorySeenLineRepository(() => start);
    for (let i = 0; i <= SEEN_LINES_PER_OWNER_MAX; i++) {
      await full.addIfNew(owner, { ...line, text: String(i) });
    }
    expect(await full.addIfNew(owner, { ...line, text: "1" })).toBe(false);
    expect(await full.addIfNew(owner, { ...line, text: "0" })).toBe(true);
  });
});
