import { describe, expect, it } from "vitest";
import type { IntelHullTarget } from "../application/intel-hull-evidence.usecase";
import { intelHullFromSnapshot } from "./intel-hull-snapshot.client";
import { latestSchema } from "./latest-snapshot.client";

const now = Date.parse("2026-12-18T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const target: IntelHullTarget = {
  systemId: 30000142,
  characterId: 90000001,
  sightedAt: now - 30_000,
  reportedHull: { shipTypeId: null, shipGroupId: null, shipName: null },
};
const attacker = {
  characterId: 90000001,
  shipTypeId: 22456,
  shipGroupId: 541,
  corporationId: null,
  allianceId: null,
};
const victim = { ...attacker, characterId: 90000002, shipTypeId: 587, shipGroupId: 25 };
const raw = latestSchema.parse({
  v: 1,
  generatedAt: ago(0),
  names: { "22456": "Sabre", "11963": "Rapier" },
  tickers: {},
  coverage: {
    since: ago(75),
    collectingSince: ago(75),
    updatedAt: ago(0),
    caughtUp: true,
    gaps: [],
  },
  killmails: [5, 10, 15, 20, 25, 65].map((minutes, i) => ({
    id: i + 1,
    sequence: i + 1,
    occurredAt: ago(minutes),
    totalValue: 20,
    systemId: i === 5 ? 30000144 : 30000142,
    victim,
    attackers: i === 4 ? [{ ...attacker, shipTypeId: 11963 }] : [attacker],
  })),
});

describe("intelHullFromSnapshot", () => {
  it("uses only exact-system own raw observations once the existing snapshot covers the window", () => {
    expect(intelHullFromSnapshot(raw, target, now)).toMatchObject({
      percent: 80,
      matchingSamples: 4,
      samples: 5,
      shipName: "Sabre",
      context: "single-attacker",
    });
    expect(intelHullFromSnapshot(raw, { ...target, systemId: 30000143 }, now)).toBeNull();
    expect(intelHullFromSnapshot(raw, { ...target, characterId: 90000003 }, now)).toBeNull();
  });

  it("fails closed on an old, unconfirmed, gapped, blocked or trimmed snapshot", () => {
    for (const coverage of [
      { ...raw.coverage, updatedAt: undefined },
      { ...raw.coverage, caughtUp: false },
      { ...raw.coverage, updatedAt: ago(1) },
      { ...raw.coverage, since: ago(30) },
      { ...raw.coverage, collectingSince: ago(30) },
      { ...raw.coverage, blockedUntil: new Date(now + 1000).toISOString() },
      { ...raw.coverage, gaps: [{ from: ago(40), to: ago(35) }] },
    ]) {
      expect(intelHullFromSnapshot({ ...raw, coverage }, target, now)).toBeNull();
    }
    expect(intelHullFromSnapshot(raw, target, now + 121_000)).toBeNull();
    expect(
      intelHullFromSnapshot({ ...raw, killmails: raw.killmails.slice(0, 5) }, target, now),
    ).toBeNull();
  });
});
