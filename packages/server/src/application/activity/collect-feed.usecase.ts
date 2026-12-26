import { log } from "../../utils/logger";
import {
  UnreadableFeedGeneration,
  type FeedCheckpointStore,
  type FeedGenerations,
  type FeedNotification,
  type FeedNotifications,
  type ScheduledFeedState,
} from "./feed-publication.port";
import { FeedPublication } from "./feed-publication.usecase";
import { FeedReadBlocked, FeedReadDeferred, type FeedReadBudget } from "./feed-read-budget.port";
import type { FeedSource } from "./killmail-feed.port";
import type { NamedKillmail } from "./killmail-files.port";
import type { PrepareKillmailFiles } from "./prepare-killmail-files.usecase";
import { FEED_TIP_WAIT_MS, RunKillmailFeed } from "./run-killmail-feed.usecase";
import { ThrottleFeedSource } from "./throttle-feed-source.usecase";

/** Time kept back for one publication step, and for publishing everything a run has read. */
const PUBLISH_STEP_MS = 12_000;
const PUBLISH_ALL_MS = 30_000;
/** Keeps a notification that only lists the omitted kills under 30,000 bytes. */
const MAX_KILLS_PER_RUN = 200;

export interface CollectFeedDependencies<State extends ScheduledFeedState> {
  readonly checkpoints: FeedCheckpointStore;
  readonly generations: FeedGenerations<State>;
  readonly notifications: FeedNotifications;
  readonly budget: FeedReadBudget;
  readonly source: FeedSource;
  readonly prepare: PrepareKillmailFiles;
  /** A silence longer than this counts as a break in reading. */
  readonly breakMs: number;
}

export interface FeedRun {
  /** How long this run may still take. */
  remainingMs(): number;
  readonly schedulerExecutionId?: string | undefined;
}

export type FeedCollection =
  /** An accepted generation is not fully published yet; the next run goes on with it. */
  | { readonly status: "pending" }
  /** Nothing was read, or the reading has to wait. */
  | { readonly status: "deferred"; readonly retryAt?: number }
  /** `unavailable`: there is no killmail to publish yet. */
  | { readonly status: "collected" | "unavailable"; readonly steps: number };

/** What a run has done so far, for its one line in the log. */
interface Progress<State> {
  state?: State;
  reads: number;
  steps: number;
  kills: { named: NamedKillmail; replay: boolean }[];
  /** What stopped the reading. The kills read before it are still published. */
  failure?: unknown;
  notifications: FeedNotification[];
  publishedCursor?: number | undefined;
}

/**
 * One scheduled run: finish the publication the last run left, read the new killmails, publish them.
 * There is one writer, and no upstream read until what was accepted before is published.
 */
export class CollectFeed<State extends ScheduledFeedState> {
  private readonly publication: FeedPublication;

  constructor(private readonly deps: CollectFeedDependencies<State>) {
    this.publication = new FeedPublication(deps.checkpoints, deps.generations, deps.notifications);
  }

  async execute(run: FeedRun): Promise<FeedCollection> {
    const startedAt = Date.now();
    const progress: Progress<State> = { reads: 0, steps: 0, kills: [], notifications: [] };
    let status: FeedCollection["status"] | "failed" | "rate_limited" = "failed";
    try {
      const result = await this.collect(run, progress);
      status = result.status;
      return result;
    } catch (error) {
      if (error instanceof FeedReadBlocked) status = "rate_limited";
      throw error;
    } finally {
      this.deps.generations.close();
      logCollection(status, startedAt, progress, run.schedulerExecutionId);
    }
  }

  private async collect(run: FeedRun, progress: Progress<State>): Promise<FeedCollection> {
    const canPublish = () => run.remainingMs() > PUBLISH_STEP_MS;
    const opened = await this.open(canPublish);
    if (opened === null) return { status: "pending" };
    const { generation, state } = opened;
    progress.state = state;

    const filesWereDue = state.filesDue(Date.now());
    const readFrom = Date.now();
    await this.read(run, state, progress);
    const { failure, reads, steps } = progress;
    if (steps === 0) return { status: "deferred" };
    const deferred =
      failure instanceof FeedReadDeferred
        ? ({ status: "deferred", retryAt: failure.retryAtMs } as const)
        : null;
    // Without a read there is nothing new, except the hourly history.
    if (reads === 0 && !filesWereDue && (failure === undefined || deferred !== null))
      return deferred ?? { status: "deferred" };

    const history = state.historyWrittenSince(readFrom);
    const latest = state.latestKillmails(Date.now());
    progress.notifications = this.notificationsOf(progress.kills);
    // Exactly one staged checkpoint per run, never one full snapshot per upstream read.
    const id = await this.deps.generations.stage(state, {
      history,
      latest,
      notifications: progress.notifications.map(({ body }) => body),
    });
    const accepted = await this.publication.begin(generation, {
      id,
      historyFiles: history.length,
      latest: latest !== null,
      notification: progress.notifications.length > 0,
    });
    if (!accepted) throw new Error("Feed generation changed during collection.");
    if (!(await this.publication.resume(canPublish)).ready) return { status: "pending" };
    progress.publishedCursor = latest?.lastCursor;

    if (deferred !== null) return deferred;
    if (failure !== undefined)
      throw failure instanceof Error
        ? failure
        : new Error("Feed source failed.", { cause: failure });
    return { status: latest === null ? "unavailable" : "collected", steps };
  }

  /** The published state to go on from, or null while an earlier publication is unfinished. */
  private async open(
    canPublish: () => boolean,
  ): Promise<{ generation: string | null; state: State } | null> {
    const { generations } = this.deps;
    try {
      const resumed = await this.publication.resume(canPublish);
      if (!resumed.ready) return null;
      const { generation } = resumed;
      if (generation !== null)
        return { generation, state: await generations.takeState(generation) };
    } catch (error) {
      // Any other error, such as a timeout, keeps the generation for the next run.
      if (!(error instanceof UnreadableFeedGeneration)) throw error;
      if (!(await this.publication.discard(error.generation))) throw error;
      log.warn({ event: "feed_state_dropped" });
    }
    return { generation: null, state: await generations.newState() };
  }

  /** Reads until it has caught up, something fails, or the time or the notification is used up. */
  private async read(run: FeedRun, state: State, progress: Progress<State>): Promise<void> {
    const { source, budget, prepare, breakMs } = this.deps;
    const counted: FeedSource = {
      readSequence: () => {
        progress.reads += 1;
        return source.readSequence();
      },
      readFile: (sequence) => {
        progress.reads += 1;
        return source.readFile(sequence);
      },
    };
    const reader = new RunKillmailFeed(
      new ThrottleFeedSource(counted, budget),
      state,
      {
        publish: (_event, _file, named, replay) => {
          if (named) progress.kills.push({ named, replay: replay ?? false });
        },
      },
      undefined,
      prepare,
      breakMs,
    );
    while (run.remainingMs() > PUBLISH_ALL_MS && progress.kills.length < MAX_KILLS_PER_RUN) {
      let delay = FEED_TIP_WAIT_MS;
      try {
        delay = await reader.step();
      } catch (error) {
        progress.failure = error;
      }
      progress.steps += 1;
      if (progress.failure !== undefined || delay >= FEED_TIP_WAIT_MS) return;
      if (run.remainingMs() <= delay + PUBLISH_ALL_MS) return;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }

  /** New kills and kills read again go out apart, so that an old kill never looks new. */
  private notificationsOf(kills: Progress<State>["kills"]): FeedNotification[] {
    return [false, true].flatMap((replay) => {
      const named = kills.filter((kill) => kill.replay === replay).map((kill) => kill.named);
      return named.length > 0 ? [this.deps.notifications.compose(named, replay)] : [];
    });
  }
}

function logCollection(
  status: FeedCollection["status"] | "failed" | "rate_limited",
  startedAt: number,
  {
    state,
    reads,
    steps,
    kills,
    failure,
    notifications,
    publishedCursor,
  }: Progress<ScheduledFeedState>,
  schedulerExecutionId: string | undefined,
): void {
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
    status,
    elapsedMs: now - startedAt,
    reads,
    steps,
    processed: kills.length,
    nextSequence: position?.next ?? null,
    knownHead: position?.head || null,
    publishedCursor: publishedCursor ?? null,
    forwardLagMs: position?.files?.latestForwardMs
      ? Math.max(0, now - position.files.latestForwardMs)
      : null,
    backoffSkipped: reads === 0 && blockedUntilMs > startedAt,
    retryAt: blockedUntilMs > now ? new Date(blockedUntilMs).toISOString() : null,
  };
  if (status === "failed") log.error(record);
  else if (record.backoffSkipped) log.warn(record);
  else log.info(record);
}
