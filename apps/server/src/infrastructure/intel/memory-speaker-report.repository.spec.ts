import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { CLEAR_WINDOW_MS } from "@yomawari/domain/intel/intel-continuation.service";
import type { PlacedReport } from "@yomawari/domain/intel/intel-report.value";
import {
  MemorySpeakerReportRepository,
  SPEAKERS_PER_OWNER_MAX,
} from "./memory-speaker-report.repository";

const owner = ownerIdForCharacter(toCharacterId(1));
const other = ownerIdForCharacter(toCharacterId(2));
const start = Date.parse("2026-01-02T03:00:00Z");
const report: PlacedReport = {
  time: new Date(start),
  systemId: toSystemId(30000001),
  gateSystemId: null,
  status: "sighting",
  pilots: [],
  shipTypeIds: [],
  count: null,
  notes: [],
};

describe("MemorySpeakerReportRepository", () => {
  it("keeps a report per owner, channel (without case) and speaker", async () => {
    const repository = new MemorySpeakerReportRepository(() => start);
    await repository.put(owner, "Sample Intel", "Scout One", report);

    expect(await repository.get(owner, "sample intel", "Scout One")).toBe(report);
    expect(await repository.get(owner, "Sample Intel", "Scout Two")).toBeNull();
    expect(await repository.get(owner, "Other Intel", "Scout One")).toBeNull();
    expect(await repository.get(other, "Sample Intel", "Scout One")).toBeNull();
  });

  it("drops reports too old to join, and the longest silent beyond the limit", async () => {
    let now = start;
    const repository = new MemorySpeakerReportRepository(() => now);
    await repository.put(owner, "a", "old", report);
    now = start + CLEAR_WINDOW_MS + 1;
    await repository.put(owner, "a", "new", { ...report, time: new Date(now) });
    expect(await repository.get(owner, "a", "old")).toBeNull();

    now = start;
    for (let i = 0; i <= SPEAKERS_PER_OWNER_MAX; i++) {
      await repository.put(other, "a", String(i), report);
    }
    expect(await repository.get(other, "a", "0")).toBeNull();
    expect(await repository.get(other, "a", "1")).toBe(report);
  });
});
