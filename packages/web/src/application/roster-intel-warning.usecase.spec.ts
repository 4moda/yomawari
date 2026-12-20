import { expect, it } from "vitest";
import type { RosterLocalPosition } from "./read-local-move.usecase";
import type { RosterIntelReport, RosterIntelScan } from "./read-roster-intel.usecase";
import { advanceRosterIntelWarnings } from "./roster-intel-warning.usecase";

const armed = Date.parse("2026-12-18T10:00:00Z");
const now = armed + 30_000;
const gate = [
  { from: 10, to: 11 },
  { from: 11, to: 12 },
];
const location = (
  characterId: number,
  systemId: number,
  expiresAt = now + 30_000,
): RosterLocalPosition => ({ characterId, systemId, expiresAt });
const event = (id: number, overrides: Partial<RosterIntelReport> = {}): RosterIntelReport => ({
  id,
  observerIds: [21], // Observer is not automatically a target.
  systemId: 10,
  observedAt: "2026-12-18T10:00:10Z",
  count: 2,
  status: "sighting",
  ...overrides,
});
const context = { since: armed, now, maxJumps: 1 };
const scan = (
  reports: readonly RosterIntelReport[],
  newlyAppendedIds: readonly number[] = [],
  lateObserverAppends: RosterIntelScan["lateObserverAppends"] = [],
): RosterIntelScan => ({ reports, newlyAppendedIds, lateObserverAppends });

it("keeps distinct exact events and qualifies independent, continuously proven recipients", () => {
  const reports = [event(1), event(2)];
  const before = [location(22, 11), location(23, 12), location(24, 10, now), location(25, 10)];
  const current = [
    location(22, 11),
    location(23, 12),
    location(24, 10),
    location(25, 11),
    location(26, 10),
  ];
  expect(
    advanceRosterIntelWarnings([], scan(reports, [1, 2]), before, current, gate, context),
  ).toEqual(
    [1, 2].map((eventId) => ({
      eventId,
      systemId: 10,
      targets: [{ characterId: 22, localSystemId: 11 }],
    })),
  );
});

it("does not alert for baseline, old/future, clear, not-visible or unreachable", () => {
  const proof = [location(22, 10)];
  const reports = [
    event(1), // not new
    event(2, { observedAt: "2026-12-18T10:00:00Z" }),
    event(3, { observedAt: "2026-12-18T10:01:00Z" }),
    event(4, { status: "clear" }),
    event(5, { status: "notVisible" }),
    event(6, { systemId: 99 }),
  ];
  expect(
    advanceRosterIntelWarnings([], scan(reports, [2, 3, 4, 5, 6]), proof, proof, gate, context),
  ).toEqual([]);
});

it("adds a continuously proven nearby late observer only on a genuine new copy", () => {
  const a = location(22, 11);
  const b = location(23, 10);
  const initially = advanceRosterIntelWarnings([], scan([event(1)], [1]), [a], [a], gate, context);
  const received = event(1, { observerIds: [21, 23] });
  const late = scan([received], [], [{ eventId: 1, observerId: 23 }]);
  const update = (
    evidence: RosterIntelScan,
    before: readonly RosterLocalPosition[] = [a, b],
    current: readonly RosterLocalPosition[] = [a, b],
  ) => advanceRosterIntelWarnings(initially, evidence, before, current, gate, context);
  const both = [
    {
      eventId: 1,
      systemId: 10,
      targets: [
        { characterId: 22, localSystemId: 11 },
        { characterId: 23, localSystemId: 10 },
      ],
    },
  ];
  expect(update(late)).toEqual(both);
  expect(advanceRosterIntelWarnings(both, late, [a, b], [a, b], gate, context)).toEqual(both);
  expect(update(scan([received]))).toEqual(initially); // Proof-only or baseline attribution.
  expect(update(late, [a])).toEqual(initially); // B lacks previous proof.
  expect(update(late, [a, b], [a])).toEqual(initially); // B lost current proof.
  const distant = location(23, 12);
  expect(update(late, [a, distant], [a, distant])).toEqual(initially);
  expect(update(late, [a, b], [b])).toEqual([]); // Do not revive a warning with no remaining target.
  expect(advanceRosterIntelWarnings([], late, [a, b], [a, b], gate, context)).toEqual([]);
  const clear = event(2, { status: "clear", observedAt: received.observedAt });
  expect(update(scan([received, clear], [], late.lateObserverAppends))).toEqual([]);
});

it("does not warn for a delayed append after a long-running arm, and expires old warnings", () => {
  const continuous = [location(22, 10, now + 180_000)];
  const sighting = scan([event(1)], [1]);
  const first = advanceRosterIntelWarnings([], sighting, continuous, continuous, gate, context);
  expect(first).toHaveLength(1);
  const late = { ...context, now: armed + 70_000 }; // old enough even with valid Local proof.
  expect(advanceRosterIntelWarnings([], sighting, continuous, continuous, gate, late)).toEqual([]);
  expect(advanceRosterIntelWarnings(first, sighting, continuous, continuous, gate, late)).toEqual(
    [],
  );
});

it("retracts an older sighting on explicit clear, not NV, and allows the next newer sighting", () => {
  const continuous = [location(22, 10)];
  const old = event(1);
  const initial = advanceRosterIntelWarnings(
    [],
    scan([old], [1]),
    continuous,
    continuous,
    gate,
    context,
  );
  const clear = event(2, { status: "clear", observedAt: "2026-12-18T10:00:15Z" });
  const quiet = (reports: readonly RosterIntelReport[], newlyAppendedIds: readonly number[] = []) =>
    advanceRosterIntelWarnings(
      initial,
      scan(reports, newlyAppendedIds),
      continuous,
      continuous,
      gate,
      context,
    );
  expect(quiet([old, { ...clear, status: "notVisible" }])).toEqual(initial);
  expect(quiet([old, clear])).toEqual([]);
  const tied = event(3, { observedAt: clear.observedAt });
  expect(quiet([old, clear, tied], [3])).toEqual([]);
  const next = event(4, { observedAt: "2026-12-18T10:00:16Z" });
  expect(quiet([next, tied, clear, old], [3, 4]).map(({ eventId }) => eventId)).toEqual([4]);
});
