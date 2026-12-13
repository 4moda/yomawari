/**
 * Path where a sender (the browser, later an agent) posts log lines (ADR 0015).
 * POST requires an active session. Errors: ApiErrorResponse (api-error.ts).
 * The sender posts the lines of a channel in time order: after newer lines succeeded, it posts no
 * older ones (a failed request is retried first), or follow-up lines cannot be joined.
 */
export const INGEST_EVENTS_PATH = "/api/ingest/events";

/** Maximum number of lines in one request; a longer backfill is sent in several. */
export const INGEST_EVENTS_MAX = 200;
/** A line with a longer text is ignored (it does not fail the request). */
export const INGEST_TEXT_MAX_LENGTH = 1000;
/** A line with a longer channel or speaker name is ignored. */
export const INGEST_NAME_MAX_LENGTH = 100;
/** Largest request body in bytes: room for INGEST_EVENTS_MAX lines of the longest texts. */
export const INGEST_MAX_BODY_BYTES = 1024 * 1024;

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

/** Body of `POST /api/ingest/events`. */
export interface PostIngestEventsRequest {
  readonly events: readonly IngestEventDto[];
}

/** What became of the lines of one request; the three add up to the number sent. */
export interface IngestEventsResponse {
  /** New lines of an intel channel, passed on to be read. */
  readonly accepted: number;
  /** Lines already received before. */
  readonly duplicates: number;
  /** Lines not used: another channel or kind, too old or too long. */
  readonly ignored: number;
}
