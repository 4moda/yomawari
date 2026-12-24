import { log } from "../../utils/logger";
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { FeedPublication } from "../../application/activity/feed-publication.usecase";
import {
  UnreadableFeedGeneration,
  type FeedCheckpointStore,
  type FeedNotificationPublisher,
} from "../../application/activity/feed-publication.port";
import {
  FeedReadBlocked,
  FeedReadDeferred,
  type FeedReadBudget,
} from "../../application/activity/feed-read-budget.port";
import type { FeedSource } from "../../application/activity/killmail-feed.port";
import type { NamedKillmail } from "../../application/activity/killmail-files.port";
import type { PrepareKillmailFiles } from "../../application/activity/prepare-killmail-files.usecase";
import {
  FEED_TIP_WAIT_MS,
  RunKillmailFeed,
} from "../../application/activity/run-killmail-feed.usecase";
import { ThrottleFeedSource } from "../../application/activity/throttle-feed-source.usecase";
import { FeedGenerationRepository } from "./feed-generation.repository";
import { CloudFeedStateRepository } from "./cloud-feed-state.repository";
import type { S3FeedPublicationRepository } from "./s3-feed-publication.repository";

export interface FeedContext {
  readonly invokedFunctionArn: string;
  getRemainingTimeInMillis(): number;
}

export interface FeedDependencies {
  readonly checkpoints: FeedCheckpointStore;
  readonly objects: S3FeedPublicationRepository;
  readonly notifications: FeedNotificationPublisher;
  readonly budget: FeedReadBudget;
  readonly source: FeedSource;
  readonly prepare: PrepareKillmailFiles;
  /** A silence longer than this counts as a break in reading. */
  readonly breakMs: number;
}

/** One writer, no upstream read until the previously accepted files/notifications are durable. */
export async function collectFeed(
  deps: FeedDependencies,
  context: FeedContext,
  schedulerExecutionId?: string,
) {
  const generations = new FeedGenerationRepository(deps.objects);
  const publication = new FeedPublication(deps.checkpoints, generations, {
    async publish(batch) {
      const messages = z.array(z.string()).min(1).max(2).parse(JSON.parse(batch));
      // Both immutable envelopes retain their IDs if the second send or final acknowledgement
      // fails. Consumers already deduplicate at-least-once delivery by publication cursor.
      for (const body of messages) await deps.notifications.publish(body);
    },
  });
  const canPublish = () => context.getRemainingTimeInMillis() > 12_000;
  const invocationStartedAt = Date.now();
  let state: CloudFeedStateRepository | undefined;
  let actualReads = 0;
  let steps = 0;
  const events: { named: NamedKillmail; replay: boolean }[] = [];
  let failure: unknown;
  let publishedCursor: number | undefined;
  let notifications: { id: string; body: string }[] = [];
  const invocation: {
    status: "pending" | "deferred" | "unavailable" | "collected" | "failed" | "rate_limited";
  } = { status: "failed" };
  const finish = <T extends { status: typeof invocation.status }>(result: T): T => {
    invocation.status = result.status;
    return result;
  };
  try {
    let generation: string | null = null;
    try {
      const resumed = await publication.resume(canPublish);
      if (!resumed.ready) return finish({ status: "pending" });
      generation = resumed.generation;
      if (generation !== null) state = await generations.takeState(generation);
    } catch (error) {
      // Any other error, such as a timeout, keeps the generation for the next invocation.
      if (!(error instanceof UnreadableFeedGeneration)) throw error;
      if (!(await publication.discard(error.generation))) throw error;
      generation = null;
      log.warn({ event: "feed_state_dropped" });
    }
    // Open pages ignore kills numbered below the published file, so numbering goes on from there.
    state ??= new CloudFeedStateRepository(await deps.objects.readPublishedCursor());
    const filesWereDue = state.filesDue(Date.now());
    const source: FeedSource = {
      readSequence: () => {
        actualReads += 1;
        return deps.source.readSequence();
      },
      readFile: (sequence) => {
        actualReads += 1;
        return deps.source.readFile(sequence);
      },
    };
    const reader = new RunKillmailFeed(
      new ThrottleFeedSource(source, deps.budget),
      state,
      {
        publish: (_event, _file, named, replay) => {
          if (named) events.push({ named, replay: replay ?? false });
        },
      },
      undefined,
      deps.prepare,
      deps.breakMs,
    );
    const startedAt = Date.now();
    // Time bounds the reads; the event bound keeps a notification of omitted kills under 30,000 bytes.
    while (context.getRemainingTimeInMillis() > 30_000 && events.length < 200) {
      let delay = FEED_TIP_WAIT_MS;
      try {
        delay = await reader.step();
      } catch (error) {
        failure = error;
      }
      steps += 1;
      if (failure !== undefined || delay >= FEED_TIP_WAIT_MS) break;
      if (context.getRemainingTimeInMillis() <= delay + 30_000) break;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
    if (steps === 0) return finish({ status: "deferred" });
    if (
      actualReads === 0 &&
      !filesWereDue &&
      (failure === undefined || failure instanceof FeedReadDeferred)
    )
      return finish({
        status: "deferred",
        ...(failure instanceof FeedReadDeferred ? { retryAt: failure.retryAtMs } : {}),
      });
    const id = randomUUID();
    const history = state.historyWrittenSince(startedAt);
    const latest = state.latestKillmails(Date.now());
    notifications = [false, true].flatMap((replay) => {
      const named = events.filter((event) => event.replay === replay).map((event) => event.named);
      return named.length ? [notification(named, replay)] : [];
    });
    // Exactly one staged checkpoint per invocation, never one full snapshot per upstream read.
    await generations.stage(
      id,
      state,
      history,
      notifications.map(({ body }) => body),
    );
    if (latest !== null)
      await deps.objects.stage(id, { kind: "latest" }, gzipSync(JSON.stringify(latest)));
    if (
      !(await publication.begin(generation, {
        id,
        historyFiles: history.length,
        latest: latest !== null,
        notification: notifications.length > 0,
      }))
    )
      throw new Error("Feed generation changed during collection.");
    const committed = await publication.resume(canPublish);
    if (!committed.ready) return finish({ status: "pending" });
    publishedCursor = latest?.lastCursor;
    if (failure instanceof FeedReadDeferred)
      return finish({ status: "deferred", retryAt: failure.retryAtMs });
    if (failure !== undefined)
      throw failure instanceof Error
        ? failure
        : new Error("Feed source failed.", { cause: failure });
    return finish({ status: latest === null ? "unavailable" : "collected", steps });
  } catch (error) {
    if (error instanceof FeedReadBlocked) invocation.status = "rate_limited";
    throw error;
  } finally {
    generations.close();
    const position = state?.position();
    const now = Date.now();
    const blockedUntilMs = Math.max(
      state?.blockedUntilMs() ?? 0,
      failure instanceof FeedReadDeferred && failure.rateLimitBackoff ? failure.retryAtMs : 0,
    );
    const record = {
      event: "feed_collection",
      schedulerExecutionId,
      // Fanout logs the same IDs. A pending notification is sent by a later run.
      notificationIds: notifications.map(({ id }) => id),
      status: invocation.status,
      elapsedMs: now - invocationStartedAt,
      reads: actualReads,
      steps,
      processed: events.length,
      nextSequence: position?.next ?? null,
      knownHead: position?.head || null,
      publishedCursor: publishedCursor ?? null,
      forwardLagMs: position?.files?.latestForwardMs
        ? Math.max(0, now - position.files.latestForwardMs)
        : null,
      backoffSkipped: actualReads === 0 && blockedUntilMs > invocationStartedAt,
      retryAt: blockedUntilMs > now ? new Date(blockedUntilMs).toISOString() : null,
    };
    if (record.status === "failed") log.error(record);
    else if (record.backoffSkipped) log.warn(record);
    else log.info(record);
  }
}

function notification(entries: NamedKillmail[], replay: boolean): { id: string; body: string } {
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
