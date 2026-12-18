import { expect, it } from "vitest";
import type { RosterLocalPosition } from "./read-local-move.usecase";
import type { RosterIntelReport } from "./read-roster-intel.usecase";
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
    advanceRosterIntelWarnings(
      [],
      { reports, newlyAppendedIds: [1, 2] },
      before,
      current,
      gate,
      context,
    ),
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
    advanceRosterIntelWarnings(
      [],
      { reports, newlyAppendedIds: [2, 3, 4, 5, 6] },
      proof,
      proof,
      gate,
      context,
    ),
  ).toEqual([]);
});

it("never adds recipients to a previously displayed event or restores after lost proof", () => {
  const a = location(22, 11);
  const b = location(23, 10);
  const initially = advanceRosterIntelWarnings(
    [],
    { reports: [event(1)], newlyAppendedIds: [1] },
    [a],
    [a],
    gate,
    context,
  );
  const lateReceipt = { reports: [event(1, { observerIds: [21, 22] })], newlyAppendedIds: [] };
  expect(advanceRosterIntelWarnings(initially, lateReceipt, [a, b], [a, b], gate, context)).toEqual(
    initially,
  );
  expect(advanceRosterIntelWarnings(initially, lateReceipt, [a, b], [b], gate, context)).toEqual(
    [],
  );
  expect(advanceRosterIntelWarnings([], lateReceipt, [a, b], [a, b], gate, context)).toEqual([]);
  expect(advanceRosterIntelWarnings(initially, lateReceipt, [], [a], gate, context)).toEqual([]);
});

it("does not warn for a delayed append after a long-running arm, and expires old warnings", () => {
  const continuous = [location(22, 10, now + 180_000)];
  const scan = { reports: [event(1)], newlyAppendedIds: [1] };
  const first = advanceRosterIntelWarnings([], scan, continuous, continuous, gate, context);
  expect(first).toHaveLength(1);
  const late = { ...context, now: armed + 70_000 }; // old enough even with valid Local proof.
  expect(advanceRosterIntelWarnings([], scan, continuous, continuous, gate, late)).toEqual([]);
  expect(advanceRosterIntelWarnings(first, scan, continuous, continuous, gate, late)).toEqual([]);
});

it("retracts an older sighting on explicit clear, not NV, and allows the next newer sighting", () => {
  const continuous = [location(22, 10)];
  const old = event(1);
  const initial = advanceRosterIntelWarnings(
    [],
    { reports: [old], newlyAppendedIds: [1] },
    continuous,
    continuous,
    gate,
    context,
  );
  const clear = event(2, { status: "clear", observedAt: "2026-12-18T10:00:15Z" });
  const quiet = (reports: readonly RosterIntelReport[], newlyAppendedIds: readonly number[] = []) =>
    advanceRosterIntelWarnings(
      initial,
      { reports, newlyAppendedIds },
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
