import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { detectGangs, type GangObservation } from "./gang-detector.service";
import { createGangPolicy, DEFAULT_GANG_POLICY } from "./gang-policy.value";
import type { Capability, SightingSource } from "./gang.entity";

const SYS_A = toSystemId(30000142);
const SYS_B = toSystemId(30000144);
const SYS_C = toSystemId(30000145);
const SYS_D = toSystemId(30004759);

const c = (id: number) => toCharacterId(id);

function obs(
  systemId: ReturnType<typeof toSystemId>,
  isoTime: string,
  memberIds: number[],
  options: { source?: SightingSource; capabilities?: Capability[] } = {},
): GangObservation {
  return {
    systemId,
    observedAt: new Date(isoTime),
    source: options.source ?? "killmail",
    memberIds: memberIds.map(c),
    capabilities: options.capabilities ?? [],
  };
}

describe("detectGangs", () => {
  it("groups co-attackers across kills via connected components, ignores groups below minMembers, and ignores stale observations", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const result = detectGangs(
      [
        // Kill 1: pilots 1 & 2 (only 2 alone)
        obs(SYS_A, "2026-12-08T11:10:00Z", [1, 2], { capabilities: ["interdictor"] }),
        // Kill 2: pilots 2 & 3 -> bridges 1-2-3 into a 3-member gang!
        obs(SYS_B, "2026-12-08T11:30:00Z", [2, 3], { capabilities: ["cyno"] }),
        // Separate pair 10 & 11 -> below minMembers (3), excluded
        obs(SYS_C, "2026-12-08T11:45:00Z", [10, 11]),
        // Expired kill (exact 2h boundary) -> excluded
        obs(SYS_D, "2026-12-08T10:00:00Z", [20, 21, 22]),
      ],
      now,
      DEFAULT_GANG_POLICY,
    );

    expect(result.gangs).toHaveLength(1);
    const [gang] = result.gangs;
    expect(gang?.id).toBe("gang-1");
    expect(gang?.members).toEqual([c(1), c(2), c(3)]);
    expect(gang?.lastSeen).toEqual({
      systemId: SYS_B,
      observedAt: new Date("2026-12-08T11:30:00Z"),
      source: "killmail",
    });
    expect(gang?.capabilities).toEqual(["interdictor", "cyno"]);
    expect(result.events).toEqual([
      {
        type: "GangSighted",
        gang,
        observedAt: new Date("2026-12-08T11:30:00Z"),
      },
    ]);
  });

  it("tracks the gang lifecycle from gang-rules.md: create, grow, intel sighting, move, and expire", () => {
    // 22:31 System A: 6 pilots kill -> Gang G created
    const step1 = detectGangs(
      [obs(SYS_A, "2026-12-08T22:31:00Z", [1, 2, 3, 4, 5, 6], { capabilities: ["interdictor"] })],
      new Date("2026-12-08T22:35:00Z"),
    );
    expect(step1.gangs).toHaveLength(1);
    const gId = step1.gangs[0]?.id;
    expect(step1.events.map((e) => e.type)).toEqual(["GangSighted"]);

    // 23:01 System B: 5 of G + 2 new pilots -> same ID, grows to 8, emits GangMoved A -> B
    const step2 = detectGangs(
      [
        obs(SYS_B, "2026-12-08T23:01:00Z", [1, 2, 3, 4, 5, 7, 8], {
          capabilities: ["heavyInterdictor"],
        }),
      ],
      new Date("2026-12-08T23:05:00Z"),
      DEFAULT_GANG_POLICY,
      step1.gangs,
    );
    expect(step2.gangs).toHaveLength(1);
    expect(step2.gangs[0]?.id).toBe(gId);
    expect(step2.gangs[0]?.members).toHaveLength(8);
    expect(step2.gangs[0]?.capabilities).toEqual(["interdictor", "heavyInterdictor"]);
    expect(step2.events).toEqual([
      {
        type: "GangMoved",
        gang: step2.gangs[0],
        fromSystemId: SYS_A,
        toSystemId: SYS_B,
        observedAt: new Date("2026-12-08T23:01:00Z"),
      },
    ]);

    // 23:15 Intel in System C with one member of G -> sighting added, emits GangMoved B -> C
    const step3 = detectGangs(
      [obs(SYS_C, "2026-12-08T23:15:00Z", [3], { source: "intel" })],
      new Date("2026-12-08T23:16:00Z"),
      DEFAULT_GANG_POLICY,
      step2.gangs,
    );
    expect(step3.gangs[0]?.id).toBe(gId);
    expect(step3.gangs[0]?.lastSeen.systemId).toBe(SYS_C);
    expect(step3.gangs[0]?.lastSeen.source).toBe("intel");
    expect(step3.events[0]?.type).toBe("GangMoved");

    // 23:41 System D: 9 pilots kill -> emits GangMoved C -> D
    const step4 = detectGangs(
      [
        obs(SYS_D, "2026-12-08T23:41:00Z", [1, 2, 3, 4, 5, 6, 7, 8, 9], {
          capabilities: ["blackOps"],
        }),
      ],
      new Date("2026-12-08T23:45:00Z"),
      DEFAULT_GANG_POLICY,
      step3.gangs,
    );
    expect(step4.gangs[0]?.id).toBe(gId);
    expect(step4.gangs[0]?.members).toHaveLength(9);
    expect(step4.gangs[0]?.capabilities).toEqual(["interdictor", "heavyInterdictor", "blackOps"]);
    expect(step4.events).toEqual([
      {
        type: "GangMoved",
        gang: step4.gangs[0],
        fromSystemId: SYS_C,
        toSystemId: SYS_D,
        observedAt: new Date("2026-12-08T23:41:00Z"),
      },
    ]);

    // 01:41 (exact 2h after last sighting at 23:41) -> GangExpired
    const step5 = detectGangs(
      [],
      new Date("2026-12-09T01:41:00Z"),
      DEFAULT_GANG_POLICY,
      step4.gangs,
    );
    expect(step5.gangs).toEqual([]);
    expect(step5.events).toEqual([
      {
        type: "GangExpired",
        gang: step4.gangs[0],
        expiredAt: new Date("2026-12-09T01:41:00Z"),
      },
    ]);
  });

  it("merges two previously separate gangs when a new kill links them and preserves the larger gang's ID", () => {
    const t1 = new Date("2026-12-08T11:00:00Z");
    const initial = detectGangs(
      [
        obs(SYS_A, "2026-12-08T10:30:00Z", [1, 2, 3]),
        obs(SYS_B, "2026-12-08T10:40:00Z", [10, 11, 12, 13]),
      ],
      t1,
    );
    expect(initial.gangs.map((g) => g.id)).toEqual(["gang-10", "gang-1"]);

    // New kill in SYS_B connects pilot 3 and pilot 10 -> merges into gang-10 (4 members > 3).
    const merged = detectGangs(
      [obs(SYS_B, "2026-12-08T11:10:00Z", [3, 10])],
      new Date("2026-12-08T11:15:00Z"),
      DEFAULT_GANG_POLICY,
      initial.gangs,
    );
    expect(merged.gangs).toHaveLength(1);
    expect(merged.gangs[0]?.id).toBe("gang-10");
    expect(merged.gangs[0]?.members).toEqual([c(1), c(2), c(3), c(10), c(11), c(12), c(13)]);
    expect(merged.events[0]?.type).toBe("GangSighted");
  });

  it("sorts multiple gangs by lastSeen descending and respects custom GangPolicy", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const policy = createGangPolicy({ memoryWindowMs: 30 * 60 * 1000, minMembers: 2 });
    const result = detectGangs(
      [
        obs(SYS_A, "2026-12-08T11:40:00Z", [1, 2]),
        obs(SYS_B, "2026-12-08T11:55:00Z", [10, 11]),
        obs(SYS_C, "2026-12-08T11:20:00Z", [20, 21]), // older than 30 min -> ignored
      ],
      now,
      policy,
    );

    expect(result.gangs.map((g) => g.id)).toEqual(["gang-10", "gang-1"]);
  });

  it("emits no duplicate events when an active previous gang has no new sightings", () => {
    const t1 = new Date("2026-12-08T11:00:00Z");
    const initial = detectGangs([obs(SYS_A, "2026-12-08T10:50:00Z", [1, 2, 3])], t1);
    const unchanged = detectGangs(
      [],
      new Date("2026-12-08T11:10:00Z"),
      DEFAULT_GANG_POLICY,
      initial.gangs,
    );

    expect(unchanged.gangs).toHaveLength(1);
    expect(unchanged.events).toEqual([]);
  });

  it("rejects an invalid now Date", () => {
    expect(() => detectGangs([], new Date(Number.NaN))).toThrow(RangeError);
  });
});
