import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import {
  INGEST_EVENTS_MAX,
  INGEST_NAME_MAX_LENGTH,
  INGEST_TEXT_MAX_LENGTH,
  type IngestEventsResponse,
} from "@yomawari/shared/ingest";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  INGEST_AUTHENTICATOR_TOKEN,
  type IngestAuthenticator,
  type IngestSender,
} from "../../application/ingestion/ingest-authenticator.port";
import {
  INGEST_EVENTS_USECASE_TOKEN,
  type IngestEventsUseCase,
} from "../../application/ingestion/ingest-events.usecase";
import type { LogLine } from "@yomawari/domain/ingestion/log-line.value";

/** The session cookie value a request carried; the routes extract it. */
export interface IngestCookieValues {
  readonly session: string | undefined;
}

export interface IngestReply {
  readonly body: IngestEventsResponse | ApiErrorResponse;
  /** True when a stale session cookie should be removed. */
  readonly clearSession: boolean;
}

/** ISO 8601 in UTC, to the second or finer. */
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** Taking log lines from a sender. Error messages never repeat what was sent. */
@injectable()
export class IngestController {
  constructor(
    @inject(INGEST_AUTHENTICATOR_TOKEN) private readonly authenticator: IngestAuthenticator,
    @inject(INGEST_EVENTS_USECASE_TOKEN) private readonly ingest: IngestEventsUseCase,
  ) {}

  /** The answer for a sender without a login, to give before the body is read; else null. */
  async refuse(cookies: IngestCookieValues): Promise<IngestReply | null> {
    return (await this.sender(cookies)) === null ? unauthorized(cookies) : null;
  }

  async post(cookies: IngestCookieValues, body: unknown): Promise<IngestReply> {
    const sender = await this.sender(cookies);
    if (sender === null) return unauthorized(cookies);
    const events =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)["events"]
        : null;
    if (!Array.isArray(events) || events.length > INGEST_EVENTS_MAX) {
      return invalid(`events must be an array of at most ${String(INGEST_EVENTS_MAX)} lines`);
    }
    const lines: LogLine[] = [];
    let tooLong = 0;
    for (const event of events) {
      const line = toLogLine(event);
      if (line === null) return invalid("An event is not a log line");
      if (isTooLong(line)) tooLong++;
      else lines.push(line);
    }
    const result = await this.ingest.execute(sender.characterId, lines);
    return { body: { ...result, ignored: result.ignored + tooLong }, clearSession: false };
  }

  private sender(cookies: IngestCookieValues): Promise<IngestSender | null> {
    return this.authenticator.authenticate({ sessionSecret: cookies.session ?? null });
  }
}

function unauthorized(cookies: IngestCookieValues): IngestReply {
  return {
    body: apiError("unauthorized", "Login required"),
    clearSession: cookies.session !== undefined,
  };
}

function invalid(message: string): IngestReply {
  return { body: apiError("badRequest", message), clearSession: false };
}

function toLogLine(event: unknown): LogLine | null {
  if (typeof event !== "object" || event === null) return null;
  const { kind, channel, timestamp, speaker, text, characterId } = event as Record<string, unknown>;
  if (
    (kind !== "chat" && kind !== "game") ||
    typeof channel !== "string" ||
    typeof timestamp !== "string" ||
    typeof speaker !== "string" ||
    typeof text !== "string" ||
    typeof characterId !== "number" ||
    !Number.isSafeInteger(characterId) ||
    characterId <= 0 ||
    !UTC_TIME.test(timestamp)
  ) {
    return null;
  }
  const time = new Date(timestamp);
  if (Number.isNaN(time.getTime())) return null;
  return {
    kind,
    channel: channel.trim(),
    time,
    speaker,
    text,
    characterId: toCharacterId(characterId),
  };
}

function isTooLong({ channel, speaker, text }: LogLine): boolean {
  return (
    channel.length > INGEST_NAME_MAX_LENGTH ||
    speaker.length > INGEST_NAME_MAX_LENGTH ||
    text.length > INGEST_TEXT_MAX_LENGTH
  );
}

export const INGEST_CONTROLLER_TOKEN = createToken<IngestController>("ingestion.IngestController");
