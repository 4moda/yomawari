import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  FeedNotification,
  FeedNotificationPublisher,
  FeedNotifications,
} from "../../application/activity/feed-publication.port";
import type { NamedKillmail } from "../../application/activity/killmail-files.port";

/** The messages of one generation, sent as they were saved with it. */
export class FeedNotificationClient implements FeedNotifications {
  constructor(private readonly publisher: FeedNotificationPublisher) {}

  compose(kills: readonly NamedKillmail[], replay: boolean): FeedNotification {
    return compose(kills, replay);
  }

  /**
   * Both immutable envelopes keep their IDs if the second send or the final acknowledgement fails.
   * Consumers already deduplicate at-least-once delivery by publication cursor.
   */
  async publish(batch: string): Promise<void> {
    const messages = z.array(z.string()).min(1).max(2).parse(JSON.parse(batch));
    for (const body of messages) await this.publisher.publish(body);
  }
}

function compose(entries: readonly NamedKillmail[], replay: boolean): FeedNotification {
  const envelope = {
    v: 1,
    type: "killmail.observed",
    id: randomUUID(),
    at: new Date().toISOString(),
    replay,
  };
  const names = Object.assign({}, ...entries.map((entry) => entry.names)) as Record<string, string>;
  const tickers = Object.assign({}, ...entries.map((entry) => entry.tickers)) as Record<
    string,
    string
  >;
  let body = JSON.stringify({
    ...envelope,
    killmails: entries.map((entry) => entry.killmail),
    names,
    tickers,
  });
  if (Buffer.byteLength(body) > 30_000) {
    const omitted = entries.map(({ killmail: { id, sequence, systemId, occurredAt, cursor } }) => ({
      id,
      sequence,
      systemId,
      occurredAt,
      cursor,
    }));
    body = JSON.stringify({ ...envelope, killmails: [], names: {}, tickers: {}, omitted });
  }
  return { id: envelope.id, body };
}
