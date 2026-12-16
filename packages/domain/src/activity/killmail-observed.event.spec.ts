import { describe, expect, it } from "vitest";
import { createKillmailObserved } from "./killmail-observed.event";
import { createKillmail } from "./killmail.entity";

const KILLMAIL = createKillmail({
  id: 5001,
  occurredAt: new Date("2026-12-08T11:55:00Z"),
  systemId: 30000142,
  victim: {
    characterId: 90000001,
    corporationId: 98000001,
    allianceId: null,
    shipTypeId: 603,
    shipGroupId: 25,
  },
  attackers: [],
  totalValue: 1_500_000,
});

describe("createKillmailObserved", () => {
  it("creates a frozen KillmailObserved event with a cloned observedAt Date", () => {
    const observedAt = new Date("2026-12-08T12:00:00Z");
    const event = createKillmailObserved(KILLMAIL, observedAt);

    observedAt.setUTCFullYear(1999);

    expect(event).toEqual({
      killmail: KILLMAIL,
      observedAt: new Date("2026-12-08T12:00:00Z"),
    });
    expect(Object.isFrozen(event)).toBe(true);
  });

  it("rejects an invalid observedAt Date", () => {
    expect(() => createKillmailObserved(KILLMAIL, new Date(Number.NaN))).toThrow(RangeError);
  });
});
