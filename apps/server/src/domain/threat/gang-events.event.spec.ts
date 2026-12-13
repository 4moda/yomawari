import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createGangExpired, createGangMoved, createGangSighted } from "./gang-events.event";
import { createGang } from "./gang.entity";

const T0 = new Date("2026-12-08T10:00:00Z");
const T1 = new Date("2026-12-08T11:00:00Z");

const GANG = createGang({
  id: "gang-1",
  members: [1, 2, 3],
  sightings: [{ systemId: 30000142, observedAt: T0, source: "killmail" }],
  capabilities: ["interdictor"],
});

describe("gang domain events", () => {
  it("creates frozen GangSighted, GangMoved, and GangExpired events with cloned Dates", () => {
    const t = new Date(T1);
    const sighted = createGangSighted(GANG, t);
    const moved = createGangMoved(GANG, toSystemId(30000142), toSystemId(30004759), t);
    const expired = createGangExpired(GANG, t);

    t.setUTCFullYear(1999);

    expect(sighted).toEqual({ type: "GangSighted", gang: GANG, observedAt: T1 });
    expect(moved).toEqual({
      type: "GangMoved",
      gang: GANG,
      fromSystemId: toSystemId(30000142),
      toSystemId: toSystemId(30004759),
      observedAt: T1,
    });
    expect(expired).toEqual({ type: "GangExpired", gang: GANG, expiredAt: T1 });
    expect(Object.isFrozen(sighted)).toBe(true);
    expect(Object.isFrozen(moved)).toBe(true);
    expect(Object.isFrozen(expired)).toBe(true);
  });

  it("rejects invalid timestamps", () => {
    const bad = new Date(Number.NaN);
    expect(() => createGangSighted(GANG, bad)).toThrow(RangeError);
    expect(() => createGangMoved(GANG, toSystemId(30000142), toSystemId(30004759), bad)).toThrow(
      RangeError,
    );
    expect(() => createGangExpired(GANG, bad)).toThrow(RangeError);
  });
});
