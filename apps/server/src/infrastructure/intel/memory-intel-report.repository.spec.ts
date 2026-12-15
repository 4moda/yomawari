import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";
import { MemoryIntelReportRepository } from "./memory-intel-report.repository";

const owner = ownerIdForCharacter(toCharacterId(1));
const kept: KeptReport = {
  scope: "private",
  report: {
    time: new Date("2026-01-02T03:00:00Z"),
    systemId: toSystemId(30000001),
    gateSystemId: null,
    status: "sighting",
    pilots: [],
    shipTypeIds: [],
    count: null,
    notes: [],
  },
};

describe("MemoryIntelReportRepository", () => {
  it("keeps each owner's reports apart", async () => {
    const repository = new MemoryIntelReportRepository();
    await repository.put(owner, [kept]);

    expect(await repository.get(owner)).toEqual([kept]);
    expect(await repository.get(ownerIdForCharacter(toCharacterId(2)))).toEqual([]);
    await repository.put(owner, []);
    expect(await repository.get(owner)).toEqual([]);
  });
});
