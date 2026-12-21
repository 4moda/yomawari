import type { FeedEvents, FeedState } from "../application/activity/killmail-feed.port";
import { PrepareKillmailFiles } from "../application/activity/prepare-killmail-files.usecase";
import {
  FEED_TIP_WAIT_MS,
  RunKillmailFeed,
} from "../application/activity/run-killmail-feed.usecase";
import { EsiNamesClient } from "../infrastructure/activity/esi-names.client";
import { EsiShipGroupsClient } from "../infrastructure/activity/esi-ship-groups.client";
import { EsiTickersClient } from "../infrastructure/activity/esi-tickers.client";
import { ZkillboardFeedClient } from "../infrastructure/activity/zkillboard-feed.client";

// Leave time for a bounded R2Z2 request (10s), enrichment (1s) and checkpointing.
const STEP_HEADROOM_MS = 15_000;

/**
 * Compose only after restoring the durable Feed state. Unlike the desktop process,
 * a scheduled invocation must return instead of sleeping at the tip or starting
 * another read near its deadline. One invocation owns one reader.
 */
export function createAwsFeedTick(state: FeedState, events: FeedEvents) {
  const feed = new RunKillmailFeed(
    new ZkillboardFeedClient(),
    state,
    events,
    undefined,
    new PrepareKillmailFiles(
      new EsiNamesClient(),
      new EsiTickersClient(),
      new EsiShipGroupsClient(),
    ),
  );
  return async (context: { getRemainingTimeInMillis(): number }) => {
    while (context.getRemainingTimeInMillis() > STEP_HEADROOM_MS) {
      const delay = await feed.step();
      if (
        delay >= FEED_TIP_WAIT_MS ||
        context.getRemainingTimeInMillis() <= delay + STEP_HEADROOM_MS
      )
        return;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  };
}
