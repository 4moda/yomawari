import type { FeedFile, FeedFileProgress } from "./killmail-feed.port";

const GAP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface FileRead {
  readonly file: FeedFile;
  readonly backfill: boolean;
  readonly skipped: boolean;
}

/** Checks whether a stored R2Z2 envelope has a real sequence. Earlier store formats lack it. */
export const hasSequence = <T extends { readonly sequence?: number }>(
  file: T,
): file is T & { readonly sequence: number } =>
  file.sequence !== undefined && Number.isSafeInteger(file.sequence) && file.sequence >= 0;

export function trackKillmailCoverage(
  previous: FeedFileProgress | undefined,
  read: FileRead | null,
  resetAtMs: number | null,
  seeded: readonly { readonly sequence: number; readonly publishedMs: number }[],
  nowMs: number,
): FeedFileProgress | undefined {
  const observed =
    read !== null && typeof read.file === "object" && hasSequence(read.file) ? read.file : null;
  const imported = seeded[0];
  const first = imported ?? observed;
  let progress =
    previous ??
    (first === null
      ? undefined
      : {
          collectingSinceMs: first.publishedMs,
          sinceMs: first.publishedMs,
          oldestMs: first.publishedMs,
          latestForwardMs: first.publishedMs,
          forwardGapFromMs: null,
          backfillGapToMs: null,
          gaps: [],
          lastSequence: first.sequence,
          caughtUpUntilMs: 0,
        });
  if (progress === undefined) return undefined;
  for (const file of seeded) {
    progress = {
      ...progress,
      collectingSinceMs: Math.min(progress.collectingSinceMs, file.publishedMs),
      sinceMs: Math.max(progress.sinceMs, file.publishedMs),
      latestForwardMs: Math.max(progress.latestForwardMs, file.publishedMs),
      lastSequence: Math.max(progress.lastSequence, file.sequence),
    };
  }
  if (resetAtMs !== null) {
    progress = {
      ...progress,
      forwardGapFromMs: progress.forwardGapFromMs ?? resetAtMs,
      backfillGapToMs: null,
    };
  }
  const gaps = progress.gaps.filter(({ toMs }) => toMs > nowMs - GAP_RETENTION_MS);
  if (observed === null) {
    if (read?.skipped !== true) return { ...progress, gaps };
    return read.backfill
      ? { ...progress, gaps, backfillGapToMs: progress.oldestMs }
      : {
          ...progress,
          gaps,
          forwardGapFromMs: progress.forwardGapFromMs ?? progress.latestForwardMs,
        };
  }
  const { publishedMs, sequence } = observed;
  const common = {
    collectingSinceMs: Math.min(progress.collectingSinceMs, publishedMs),
    lastSequence: Math.max(progress.lastSequence, sequence),
  };
  if (read?.backfill === true) {
    const toMs = progress.backfillGapToMs;
    if (toMs !== null && publishedMs < toMs) gaps.push({ fromMs: publishedMs, toMs });
    return {
      ...progress,
      ...common,
      gaps: recentGaps(gaps),
      oldestMs: Math.min(progress.oldestMs, publishedMs),
      sinceMs:
        toMs === null && progress.oldestMs === progress.sinceMs
          ? Math.min(progress.sinceMs, publishedMs)
          : progress.sinceMs,
      backfillGapToMs: null,
    };
  }
  const fromMs = progress.forwardGapFromMs;
  if (fromMs !== null && fromMs < publishedMs) gaps.push({ fromMs, toMs: publishedMs });
  return {
    ...progress,
    ...common,
    gaps: recentGaps(gaps),
    sinceMs: fromMs === null ? progress.sinceMs : Math.max(progress.sinceMs, publishedMs),
    latestForwardMs: Math.max(progress.latestForwardMs, publishedMs),
    forwardGapFromMs: null,
  };
}

function recentGaps(gaps: { fromMs: number; toMs: number }[]) {
  return gaps.sort((a, b) => a.toMs - b.toMs).slice(-100);
}
