/** Maximum unique pilot names allowed in one pasted local snapshot. */
export const LOCAL_MAX_PILOTS = 500;

/** Raised when a pasted local snapshot exceeds `LOCAL_MAX_PILOTS` unique pilots. */
export class LocalSnapshotTooLargeError extends Error {
  override readonly name = "LocalSnapshotTooLargeError";

  constructor(count: number) {
    super(
      `Local snapshot exceeds maximum of ${String(LOCAL_MAX_PILOTS)} pilots (got ${String(count)})`,
    );
  }
}

/**
 * Deduplicated list of pilot names pasted from Local chat (value LocalSnapshot in
 * docs/domain/contexts.md). Immutable once created.
 */
export interface LocalSnapshot {
  readonly names: readonly string[];
  readonly capturedAt: Date;
}

/**
 * Parses newline-separated pilot names: trims whitespace, skips blank lines, deduplicates
 * case-insensitively keeping the first spelling, and enforces `LOCAL_MAX_PILOTS`.
 */
export function parseLocalSnapshot(text: string, capturedAt: Date): LocalSnapshot {
  if (!Number.isFinite(capturedAt.getTime())) {
    throw new RangeError("capturedAt must be a valid Date");
  }

  const seen = new Set<string>();
  const names: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(trimmed);
  }

  if (names.length > LOCAL_MAX_PILOTS) {
    throw new LocalSnapshotTooLargeError(names.length);
  }

  return Object.freeze({
    names: Object.freeze(names),
    capturedAt: new Date(capturedAt.getTime()),
  });
}
