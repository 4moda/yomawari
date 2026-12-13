import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { createGangPolicy, DEFAULT_GANG_MEMORY_WINDOW_MS } from "./gang-policy.value";
import { createGang, createSighting, gangConfidence, isGangExpired, toGangId } from "./gang.entity";

const T0 = new Date("2026-12-08T10:00:00Z");
const T1 = new Date("2026-12-08T11:00:00Z");

describe("createGang", () => {
  it("creates a deeply frozen Gang with deduplicated sorted members, chronological sightings, canonical capabilities, and lastSeen", () => {
    const t0Copy = new Date(T0);
    const gang = createGang({
      id: "gang-1",
      members: [9003, 9001, 9002, 9001],
      sightings: [
        { systemId: 30004759, observedAt: T1, source: "intel" },
        { systemId: 30000142, observedAt: t0Copy, source: "killmail" },
      ],
      capabilities: ["cyno", "interdictor", "cyno"],
    });

    t0Copy.setUTCFullYear(1999);

    expect(gang.id).toBe(toGangId("gang-1"));
    expect(gang.members).toEqual([toCharacterId(9001), toCharacterId(9002), toCharacterId(9003)]);
    expect(gang.sightings).toEqual([
      createSighting({ systemId: 30000142, observedAt: T0, source: "killmail" }),
      createSighting({ systemId: 30004759, observedAt: T1, source: "intel" }),
    ]);
    expect(gang.lastSeen).toEqual(
      createSighting({ systemId: 30004759, observedAt: T1, source: "intel" }),
    );
    expect(gang.capabilities).toEqual(["interdictor", "cyno"]);
    expect(Object.isFrozen(gang)).toBe(true);
    expect(Object.isFrozen(gang.members)).toBe(true);
    expect(Object.isFrozen(gang.sightings)).toBe(true);
    expect(Object.isFrozen(gang.capabilities)).toBe(true);
  });

  it("enforces minMembers, non-empty sightings, and valid ids", () => {
    const sighting = { systemId: 30000142, observedAt: T0, source: "killmail" as const };

    expect(() =>
      createGang({ id: "g1", members: [1, 2], sightings: [sighting], capabilities: [] }),
    ).toThrow(RangeError);
    expect(() =>
      createGang({ id: "g1", members: [1, 1, 2], sightings: [sighting], capabilities: [] }),
    ).toThrow(RangeError);
    expect(() =>
      createGang({ id: "g1", members: [1, 2, 3], sightings: [], capabilities: [] }),
    ).toThrow(RangeError);
    expect(() =>
      createGang({ id: "   ", members: [1, 2, 3], sightings: [sighting], capabilities: [] }),
    ).toThrow(RangeError);
    expect(() =>
      createGang({
        id: "g1",
        members: [1, 2, 3],
        sightings: [{ systemId: 30000142, observedAt: new Date(Number.NaN), source: "killmail" }],
        capabilities: [],
      }),
    ).toThrow(RangeError);

    // Custom policy with minMembers: 2 accepts 2 members.
    const small = createGang(
      { id: "g2", members: [1, 2], sightings: [sighting], capabilities: [] },
      createGangPolicy({ minMembers: 2 }),
    );
    expect(small.members).toEqual([toCharacterId(1), toCharacterId(2)]);
  });
});

describe("isGangExpired & gangConfidence", () => {
  const gang = createGang({
    id: "gang-1",
    members: [1, 2, 3],
    sightings: [{ systemId: 30000142, observedAt: T0, source: "killmail" }],
    capabilities: [],
  });

  it("expires exactly at memoryWindowMs and decays confidence linearly from 1 to 0", () => {
    expect(isGangExpired(gang, T0)).toBe(false);
    expect(gangConfidence(T0, T0)).toBe(1);

    // Halfway through 2-hour window -> 0.5
    const mid = new Date(T0.getTime() + DEFAULT_GANG_MEMORY_WINDOW_MS / 2);
    expect(isGangExpired(gang, mid)).toBe(false);
    expect(gangConfidence(T0, mid)).toBeCloseTo(0.5, 10);

    // 1ms before expiry -> not expired
    const justBefore = new Date(T0.getTime() + DEFAULT_GANG_MEMORY_WINDOW_MS - 1);
    expect(isGangExpired(gang, justBefore)).toBe(false);
    expect(gangConfidence(T0, justBefore)).toBeGreaterThan(0);

    // At expiry -> expired and confidence 0
    const atExpiry = new Date(T0.getTime() + DEFAULT_GANG_MEMORY_WINDOW_MS);
    expect(isGangExpired(gang, atExpiry)).toBe(true);
    expect(gangConfidence(T0, atExpiry)).toBe(0);

    // Past expiry -> clamped to 0; future lastSeenAt -> clamped to 1
    expect(gangConfidence(T0, new Date(atExpiry.getTime() + 60_000))).toBe(0);
    expect(gangConfidence(T1, T0)).toBe(1);
  });

  it("rejects invalid Dates", () => {
    expect(() => isGangExpired(gang, new Date(Number.NaN))).toThrow(RangeError);
    expect(() => gangConfidence(new Date(Number.NaN), T0)).toThrow(RangeError);
    expect(() => gangConfidence(T0, new Date(Number.NaN))).toThrow(RangeError);
  });
});
