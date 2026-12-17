import { describe, expect, it } from "vitest";
import type { KillmailObservedFrame } from "./killmail-observed.client";
import { streamSnapshotSchema } from "./recent-kills.client";
import {
  emptyKillmailStream,
  mergedLatestKillmails,
  needsKillmailSnapshot,
  reduceKillmailStream,
  type KillmailStreamState,
} from "./killmail-stream.client";

const time = "2026-12-17T09:00:00.000Z";
const participant = {
  characterId: 1,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function kill(id: number, sequence: number, occurredAt = time) {
  return {
    id,
    sequence,
    occurredAt,
    publishedAt: time,
    systemId: 1,
    totalValue: sequence,
    victim: participant,
    attackers: [],
  };
}

function snapshot(
  state: KillmailStreamState,
  lastSequence: number,
  ...killmails: ReturnType<typeof kill>[]
) {
  return reduceKillmailStream(state, {
    type: "snapshot",
    snapshot: {
      v: 1,
      generatedAt: time,
      lastSequence,
      coverage: { since: time, collectingSince: time, caughtUp: true, gaps: [] },
      names: { "character:1": "Snapshot Pilot" },
      tickers: {},
      killmails,
    },
  });
}

function observe(
  state: KillmailStreamState,
  killmails: KillmailObservedFrame["killmails"],
  omitted?: NonNullable<KillmailObservedFrame["omitted"]>,
) {
  return reduceKillmailStream(state, {
    type: "observed",
    frame: {
      v: 1,
      type: "killmail.observed",
      id: "fixture",
      at: time,
      names: { "character:1": "Live Pilot" },
      tickers: { "corporation:2": "CORP" },
      killmails,
      omitted,
    },
  });
}

describe("killmail stream reducer", () => {
  it("requires an exact safe snapshot cursor", () => {
    const value = snapshot(emptyKillmailStream, 10).snapshot;
    for (const lastSequence of [0, 10, Number.MAX_SAFE_INTEGER]) {
      expect(streamSnapshotSchema.parse({ ...value, lastSequence }).lastSequence).toBe(
        lastSequence,
      );
    }
    for (const lastSequence of [undefined, null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "10"]) {
      expect(streamSnapshotSchema.safeParse({ ...value, lastSequence }).success).toBe(false);
    }
  });

  it("bounds live payloads during contiguous reception and recovers through the highest sequence", () => {
    let state = snapshot(emptyKillmailStream, 0);
    for (let sequence = 1; sequence <= 2100; sequence++) {
      state = observe(state, [kill(sequence, sequence)]);
    }
    expect(state.live.size).toBe(2048);
    expect(state.received.size).toBe(0);
    expect(state.knownLast).toBe(2100);
    expect(state.recoveryThrough).toBe(2100);
    expect(needsKillmailSnapshot(state)).toBe(true);
    const lagging = snapshot(state, 2099);
    expect(lagging.knownLast).toBe(2099);
    expect(needsKillmailSnapshot(lagging)).toBe(true);
    expect(needsKillmailSnapshot(snapshot(lagging, 2100))).toBe(false);
  });

  it("bounds sparse receipt tracking and omitted payloads even when the highest is evicted", () => {
    const highest = 10_000;
    const buffered = observe(
      snapshot(emptyKillmailStream, 0),
      [],
      [
        kill(highest, highest),
        ...Array.from({ length: 2048 }, (_, index) => kill(index + 2, index + 2)),
      ],
    );
    expect(buffered.received.size).toBe(2048);
    expect(buffered.received.has(highest)).toBe(false);
    expect(buffered.omitted.size).toBe(2048);
    expect(buffered.omitted.has(highest)).toBe(false);
    expect(buffered.knownLast).toBe(0);
    expect(buffered.recoveryThrough).toBe(highest);
    const lagging = snapshot(buffered, highest - 1);
    expect(lagging.received.size).toBe(0);
    expect(lagging.omitted.size).toBe(0);
    expect(needsKillmailSnapshot(lagging)).toBe(true);
    expect(needsKillmailSnapshot(snapshot(lagging, highest))).toBe(false);
  });

  it("merges notifications received before the first snapshot and orders by occurrence", () => {
    const newer = kill(20, 12);
    const buffered = observe(emptyKillmailStream, [newer, kill(30, 11, "2026-12-17T08:59:00Z")]);
    expect(mergedLatestKillmails(buffered)).toBeNull();
    expect(needsKillmailSnapshot(buffered)).toBe(true);

    const loaded = snapshot(buffered, 11, kill(30, 11, "2026-12-17T08:59:00Z"), kill(20, 10));
    expect(mergedLatestKillmails(loaded)).toMatchObject({
      killmails: [newer, { id: 30 }],
      names: { "character:1": "Live Pilot" },
      tickers: { "corporation:2": "CORP" },
    });
    expect(loaded.knownLast).toBe(12);
    expect(needsKillmailSnapshot(loaded)).toBe(false);
    expect(buffered.snapshot).toBeNull();
  });

  it("fills out-of-order gaps and keeps the newest publication per ID", () => {
    const initial = snapshot(emptyKillmailStream, 10, kill(1, 10));
    const gap = observe(initial, [kill(1, 13)]);
    expect(gap.knownLast).toBe(10);
    expect(needsKillmailSnapshot(gap)).toBe(true);

    const filled = observe(gap, [kill(1, 12), kill(2, 11), { ...kill(1, 13), totalValue: 999 }]);
    expect(filled.knownLast).toBe(13);
    expect(needsKillmailSnapshot(filled)).toBe(false);
    expect(mergedLatestKillmails(filled)?.killmails).toEqual([kill(2, 11), kill(1, 13)]);
    expect(mergedLatestKillmails(initial)?.killmails).toEqual([kill(1, 10)]);
  });

  it("keeps notifications received during a lagging recovery and rebases from the snapshot cursor", () => {
    const initial = snapshot(emptyKillmailStream, 10, kill(1, 10));
    const gap = observe(initial, [kill(2, 13)]);
    const inFlight = observe(gap, [kill(3, 14)]);
    const lagging = snapshot(inFlight, 11, kill(1, 10));
    expect(lagging.knownLast).toBe(11);
    expect(needsKillmailSnapshot(lagging)).toBe(true);
    expect(mergedLatestKillmails(lagging)?.killmails).toEqual([
      kill(3, 14),
      kill(2, 13),
      kill(1, 10),
    ]);

    const stillLagging = snapshot(lagging, 13, kill(1, 10), kill(2, 13));
    expect(stillLagging.knownLast).toBe(13);
    expect(stillLagging.recoveryThrough).toBe(14);
    expect(needsKillmailSnapshot(stillLagging)).toBe(true);
    const recovered = snapshot(stillLagging, 14, kill(1, 10), kill(2, 13), kill(3, 14));
    expect(recovered.knownLast).toBe(14);
    expect(needsKillmailSnapshot(recovered)).toBe(false);
    expect(mergedLatestKillmails(recovered)?.killmails).toEqual(
      mergedLatestKillmails(lagging)?.killmails,
    );
  });

  it("requests a snapshot for an omitted payload even when the cursor is contiguous", () => {
    const initial = snapshot(emptyKillmailStream, 10);
    const omitted = observe(initial, [], [kill(1, 11)]);
    expect(omitted.knownLast).toBe(11);
    expect(needsKillmailSnapshot(omitted)).toBe(true);
    expect(needsKillmailSnapshot(snapshot(omitted, 10))).toBe(true);

    const recovered = snapshot(omitted, 11, kill(1, 11));
    expect(needsKillmailSnapshot(recovered)).toBe(false);
    expect(mergedLatestKillmails(recovered)?.killmails).toEqual([kill(1, 11)]);
    expect(needsKillmailSnapshot(observe(omitted, [kill(1, 12)]))).toBe(false);
  });

  it("uses an older snapshot cursor while retaining the newer display snapshot", () => {
    const initial = snapshot(emptyKillmailStream, 12, kill(2, 12));
    const live = observe(initial, [kill(1, 13)]);
    const behind = snapshot(live, 10);
    expect(behind.knownLast).toBe(10);
    expect(behind.snapshot).toBe(initial.snapshot);
    expect(behind.recoveryThrough).toBe(13);
    expect(needsKillmailSnapshot(behind)).toBe(true);
    expect(mergedLatestKillmails(behind)?.killmails).toEqual([kill(2, 12), kill(1, 13)]);
    const observed = observe(behind, [kill(3, 11), kill(4, 12), kill(5, 14)]);
    expect(observed.knownLast).toBe(12);
    expect(observed.live.has(3)).toBe(false);
    expect(observed.recoveryThrough).toBe(14);
    expect(needsKillmailSnapshot(snapshot(observed, 13))).toBe(true);
    expect(needsKillmailSnapshot(snapshot(observed, 14))).toBe(false);
  });
});
