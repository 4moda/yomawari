import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { JUMP_GRAPH_TOKEN } from "../application/cartography/star-map.port";
import type { FeedState } from "../application/activity/killmail-feed.port";
import { ENTITY_NAME_SOURCE_TOKEN } from "../application/activity/entity-name-source.port";
import { KILLMAIL_SOURCE_TOKEN } from "../application/activity/killmail-source.port";
import {
  KILLMAIL_FILES_TOKEN,
  type KillmailFiles,
} from "../application/activity/killmail-files.port";
import { PrepareKillmailFiles } from "../application/activity/prepare-killmail-files.usecase";
import { SHIP_GROUP_SOURCE_TOKEN } from "../application/activity/ship-group-source.port";
import { TICKER_SOURCE_TOKEN } from "../application/activity/ticker-source.port";
import type { Container } from "../di/container";
import { EventEmitter } from "node:events";
import { createToken } from "../di/token";
import {
  RUN_KILLMAIL_FEED_TOKEN,
  RunKillmailFeed,
} from "../application/activity/run-killmail-feed.usecase";
import { ZkillboardFeedClient } from "../infrastructure/activity/zkillboard-feed.client";
import { EsiNamesClient } from "../infrastructure/activity/esi-names.client";
import { EsiShipGroupsClient } from "../infrastructure/activity/esi-ship-groups.client";
import { EsiTickersClient } from "../infrastructure/activity/esi-tickers.client";

export const KILLMAIL_EVENTS_TOKEN = createToken<EventEmitter>("activity.KillmailEvents");

/** Registers the desktop feed. The local startup owns the supplied state and its lifetime. */
export function registerLocalFeed(
  container: Container,
  state: FeedState,
  storageFailed = false,
): void {
  container.register(ENTITY_NAME_SOURCE_TOKEN, { useClass: EsiNamesClient });
  container.register(SHIP_GROUP_SOURCE_TOKEN, { useClass: EsiShipGroupsClient });
  container.register(TICKER_SOURCE_TOKEN, { useClass: EsiTickersClient });
  // The feed collects killmails only after main.ts starts it.
  container.register(KILLMAIL_EVENTS_TOKEN, { useFactory: () => new EventEmitter() });
  container.register(RUN_KILLMAIL_FEED_TOKEN, {
    useFactory: (c) => {
      const events = c.resolve(KILLMAIL_EVENTS_TOKEN);
      return new RunKillmailFeed(
        new ZkillboardFeedClient(),
        state,
        {
          publish: (event, file, named, replay) => {
            events.emit("killmail.observed", event, file, named, replay);
          },
        },
        undefined,
        new PrepareKillmailFiles(
          c.resolve(ENTITY_NAME_SOURCE_TOKEN),
          c.resolve(TICKER_SOURCE_TOKEN),
          c.resolve(SHIP_GROUP_SOURCE_TOKEN),
        ),
      );
    },
  });
  container.register(KILLMAIL_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(RUN_KILLMAIL_FEED_TOKEN),
  });
  container.register(KILLMAIL_FILES_TOKEN, {
    useFactory: (c): KillmailFiles => {
      const feed = c.resolve(RUN_KILLMAIL_FEED_TOKEN);
      if (storageFailed) return feed;
      const graph = c.resolve(JUMP_GRAPH_TOKEN);
      // A stable timestamp lets the empty file retain its ETag until the first write.
      const updatedAt = new Date().toISOString();
      return {
        latestKillmails: (nowMs) => feed.latestKillmails(nowMs),
        systemKillmails: (systemId) => {
          if (!Number.isSafeInteger(systemId) || systemId <= 0) return null;
          const history = feed.systemKillmails(systemId);
          if (history !== null || !graph.has(toSystemId(systemId))) return history;
          return { v: 1, systemId, updatedAt, names: {}, tickers: {}, killmails: [] };
        },
      };
    },
  });
}
