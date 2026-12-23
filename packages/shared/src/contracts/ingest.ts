/**
 * Maximum number of lines read in one batch; a longer backfill takes several. The lines of a channel
 * go in time order, or follow-up lines cannot be joined.
 */
export const INGEST_EVENTS_MAX = 200;
/** A line with a longer text is ignored. */
export const INGEST_TEXT_MAX_LENGTH = 1000;
/** A line with a longer channel or speaker name is ignored. */
export const INGEST_NAME_MAX_LENGTH = 100;

/** One line of a game log. */
export interface IngestEventDto {
  readonly kind: "chat" | "game";
  /** The channel name of a chat line; "" for a game log line. */
  readonly channel: string;
  /** ISO 8601 in UTC, such as "2026-12-14T03:04:05Z". */
  readonly timestamp: string;
  /** Who said a chat line; "" for a game log line. */
  readonly speaker: string;
  readonly text: string;
  /** The character whose log the line is from. */
  readonly characterId: number;
}

/** What became of the lines of one batch; the three add up to the number sent. */
export interface IngestEventsResponse {
  /** New lines of an intel channel, passed on to be read. */
  readonly accepted: number;
  /** Lines already received before. */
  readonly duplicates: number;
  /** Lines not used: another channel or kind, too old or too long. */
  readonly ignored: number;
}
