import type { CharacterId } from "../../shared-kernel/character-id.value";

/** A line of a game log, as a sender gives it (docs/domain/contexts.md). */
export interface LogLine {
  readonly kind: "chat" | "game";
  readonly channel: string;
  readonly time: Date;
  readonly speaker: string;
  readonly text: string;
  readonly characterId: CharacterId;
}

/**
 * How old a line may be: the longest time a report is shown (30 minutes), and room for a clock
 * that differs.
 */
export const LOG_LINE_MAX_AGE_MS = 35 * 60_000;
/** How far ahead of the server's clock a line may be. */
export const LOG_LINE_MAX_AHEAD_MS = 5 * 60_000;

export function isCurrentLogLine(line: LogLine, now: Date): boolean {
  const age = now.getTime() - line.time.getTime();
  return age <= LOG_LINE_MAX_AGE_MS && -age <= LOG_LINE_MAX_AHEAD_MS;
}
