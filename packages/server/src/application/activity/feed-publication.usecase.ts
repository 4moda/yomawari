import {
  MAX_FEED_HISTORY_FILES,
  type FeedCheckpoint,
  type FeedCheckpointStore,
  type FeedGeneration,
  type FeedNotificationPublisher,
  type StagedFeedFiles,
} from "./feed-publication.port";

export type FeedReadiness =
  { readonly ready: true; readonly generation: string | null } | { readonly ready: false };

const PENDING = { ready: false } as const;

/**
 * The reserved-concurrency-one Feed owns all writes to the published paths. A process can
 * stop at any await; the next invocation must call resume before asking the source for data.
 */
export class FeedPublication {
  constructor(
    private readonly checkpoints: FeedCheckpointStore,
    private readonly files: StagedFeedFiles,
    private readonly notifications: FeedNotificationPublisher,
  ) {}

  /** Nothing can be published until this compare-and-set accepts the staged generation. */
  async begin(expectedGeneration: string | null, candidate: FeedGeneration): Promise<boolean> {
    if (
      !Number.isSafeInteger(candidate.historyFiles) ||
      candidate.historyFiles < 0 ||
      candidate.historyFiles > MAX_FEED_HISTORY_FILES ||
      ((candidate.notification || candidate.historyFiles > 0) && !candidate.latest)
    )
      throw new Error("Invalid staged Feed generation.");
    const checkpoint = await this.checkpoints.load();
    if (
      checkpoint?.pending ||
      (checkpoint?.generation ?? null) !== expectedGeneration ||
      candidate.id === expectedGeneration
    )
      return false;

    await this.files.verifyCheckpoint(candidate.id);
    return this.advance(checkpoint, {
      generation: expectedGeneration,
      pending: { ...candidate, historyWritten: 0, latestWritten: false },
    });
  }

  /** The caller budgets for one copy (read + write) and a conditional checkpoint write. */
  async resume(canWork: () => boolean): Promise<FeedReadiness> {
    if (!canWork()) return PENDING;
    let checkpoint = await this.checkpoints.load();
    while (checkpoint?.pending) {
      if (!canWork()) return PENDING;
      const { pending, generation } = checkpoint;
      let next: FeedCheckpoint["pending"];
      if (pending.historyWritten < pending.historyFiles) {
        await this.files.publishHistory(pending.id, pending.historyWritten);
        next = { ...pending, historyWritten: pending.historyWritten + 1 };
      } else if (pending.latest && !pending.latestWritten) {
        await this.files.publishLatest(pending.id);
        next = { ...pending, latestWritten: true };
      } else {
        if (pending.notification) {
          // If SNS accepted this but our acknowledgement was lost, repeating the same
          // immutable raw body is allowed. A new identity or cursor is not.
          await this.notifications.publish(await this.files.readNotification(pending.id));
        }
        next = null;
      }
      const replacement = {
        generation: next === null ? pending.id : generation,
        pending: next,
      };
      if (!(await this.advance(checkpoint, replacement))) return PENDING;
      checkpoint = { ...replacement, revision: checkpoint.revision + 1 };
    }
    return { ready: true, generation: checkpoint?.generation ?? null };
  }

  /** Drops a generation that cannot be read, so that the Feed starts as it did the first time. */
  async discard(unreadable: string): Promise<boolean> {
    const checkpoint = await this.checkpoints.load();
    if (!checkpoint || (checkpoint.pending?.id ?? checkpoint.generation) !== unreadable)
      return false;
    return this.advance(checkpoint, { generation: null, pending: null });
  }

  private advance(
    previous: FeedCheckpoint | null,
    replacement: Omit<FeedCheckpoint, "revision">,
  ): Promise<boolean> {
    const revision = (previous?.revision ?? 0) + 1;
    if (!Number.isSafeInteger(revision)) throw new Error("Feed checkpoint revision exhausted.");
    return this.checkpoints.compareAndSet(previous?.revision ?? null, { ...replacement, revision });
  }
}
