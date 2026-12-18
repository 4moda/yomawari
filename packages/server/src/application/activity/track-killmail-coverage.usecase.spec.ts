import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { expect, it } from "vitest";
import { trackKillmailCoverage, type FileRead } from "./track-killmail-coverage.usecase";

const kill = createKillmail({
  id: 1,
  occurredAt: new Date(0),
  systemId: 30_000_001,
  totalValue: 0,
  victim: {
    characterId: null,
    corporationId: null,
    allianceId: null,
    shipTypeId: null,
    shipGroupId: null,
  },
  attackers: [],
});
const read = (sequence: number, publishedMs: number, backfill = false): FileRead => ({
  file: { sequence, kill, publishedMs },
  backfill,
  skipped: false,
});

it("extends the uninterrupted range through backfill and records a forward skip", () => {
  const first = trackKillmailCoverage(undefined, read(50, 5000), null, [], 7000);
  const older = trackKillmailCoverage(first, read(49, 4900, true), null, [], 7000);
  expect(older).toMatchObject({ collectingSinceMs: 4900, sinceMs: 4900, lastSequence: 50 });
  const skipped = trackKillmailCoverage(
    older,
    { file: "unreadable", backfill: false, skipped: true },
    null,
    [],
    7000,
  );
  const next = trackKillmailCoverage(skipped, read(52, 5200), null, [], 7000);
  expect(next).toMatchObject({
    collectingSinceMs: 4900,
    sinceMs: 5200,
    lastSequence: 52,
    gaps: [{ fromMs: 5000, toMs: 5200 }],
  });
});

it("keeps a proven maximum across resets and uses the newest migrated timestamp as a boundary", () => {
  expect(trackKillmailCoverage(undefined, null, null, [], 7000)).toBeUndefined();
  const migrated = trackKillmailCoverage(
    undefined,
    null,
    null,
    [
      { sequence: 50, publishedMs: 5000 },
      { sequence: 53, publishedMs: 5300 },
    ],
    7000,
  );
  const reset = trackKillmailCoverage(migrated, null, 7000, [], 8000);
  const resumed = trackKillmailCoverage(reset, read(1, 8100), null, [], 8200);
  expect(resumed).toMatchObject({
    collectingSinceMs: 5000,
    sinceMs: 8100,
    lastSequence: 53,
    gaps: [{ fromMs: 7000, toMs: 8100 }],
  });
});
