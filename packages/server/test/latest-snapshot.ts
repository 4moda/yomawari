import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { FeedState } from "../src/application/activity/killmail-feed.port";

/** Seed the production snapshot writer without running the upstream collector. */
export function seedLatestSnapshot(state: FeedState) {
  const nowMs = Date.now();
  const older = nowMs - 120_000;
  const lastSequence = 42;
  state.commit(
    {
      next: lastSequence + 1,
      older: null,
      olderGaps: 0,
      head: lastSequence,
      oldestMs: older,
      lastAnswerMs: nowMs,
      lastAskMs: nowMs,
      catchingUp: false,
      tipRetryAtMs: 0,
      misses: 0,
      skipped: 0,
      files: {
        collectingSinceMs: older,
        sinceMs: older,
        oldestMs: older,
        latestForwardMs: nowMs,
        forwardGapFromMs: null,
        backfillGapToMs: null,
        gaps: [],
        lastSequence,
        caughtUpUntilMs: nowMs + 60_000,
      },
    },
    false,
    null,
    0,
    {
      nowMs,
      entries: [30002187, 30000142].map((system, index) => ({
        killmail: {
          id: index + 1,
          sequence: 41 + index,
          systemId: toSystemId(system),
          totalValue: 100,
          occurredAt: new Date(older + index * 60_000).toISOString(),
          publishedAt: new Date(nowMs).toISOString(),
          victim: {
            characterId: toCharacterId(90000007),
            corporationId: 98000007,
            allianceId: null,
            shipTypeId: 587,
            shipGroupId: 25,
          },
          attackers: [],
        },
        names: { 90000007: "Synthetic participant not for display" },
        tickers: {},
      })),
    },
  );
}
