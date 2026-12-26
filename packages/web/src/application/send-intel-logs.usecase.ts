import {
  INGEST_EVENTS_MAX,
  INGEST_NAME_MAX_LENGTH,
  INGEST_TEXT_MAX_LENGTH,
  type IngestEventDto,
} from "@yomawari/shared/ingest";
import {
  isLocalChannel,
  parseChatLines,
  parseLogFileName,
  type LogHeader,
} from "../domain/chat-log.service";
import type { IngestApi } from "./ingest-api.port";
import { readLogHeader } from "./list-chat-channels.usecase";
import type { LogFolder } from "./log-folder.port";

/**
 * A file started longer ago is no longer written: the game is restarted at the daily downtime.
 */
const WATCHED_MAX_AGE_MS = 48 * 60 * 60_000;
/** How often the folder is listed, for new files; in between only the known ones are read. */
export const LIST_EVERY_MS = 30_000;
const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 30_000;

export interface SendReport {
  /** The intel channels that have a log file, as the files spell them. */
  readonly watching: readonly string[];
  /** New lines the server has accepted since the start. */
  readonly sent: number;
  /**
   * What is wrong; null when nothing is. "permission": the folder may no longer be read.
   * "read": reading failed twice in a row; once is common, while the game writes a file.
   * "ignored": the new lines are of no use, as with a wrong PC clock.
   */
  readonly problem: "permission" | "loggedOut" | "send" | "read" | "ignored" | null;
}

/** How far a file has been read. */
interface Position {
  /** Bytes taken. */
  offset: number;
  /** The file's size at the last poll. */
  size: number;
}

const lowerCased = (names: readonly string[]) => new Set(names.map((name) => name.toLowerCase()));

/** A log file worth watching, as the last listing of the folder found it. */
interface WatchedFile {
  readonly fileName: string;
  readonly characterId: number;
}

/**
 * Tails the logs of the intel channels and posts their new lines, keeping the sender contract
 * (@yomawari/shared/ingest): the lines of a channel go in time order, and a failed request is sent
 * again before anything newer. The first read of a file takes the last `minutes` minutes of it,
 * so a start and a newly added channel are filled in.
 *
 * Several of the user's characters may hear a channel, each with a log of its own: a line that
 * another log already gave is taken once.
 */
export class IntelLogSender {
  private files: readonly WatchedFile[] = [];
  private listedAt = -Infinity;
  /** Headers by file name; a file's header does not change. */
  private readonly headers = new Map<string, LogHeader>();
  /** The intel channels of the latest call, in lower case. */
  private wanted = new Set<string>();
  /** Why the last request failed; null after one that succeeded. */
  private sendProblem: "send" | "loggedOut" | null = null;
  private retryAt = 0;
  private retryDelay = FIRST_RETRY_MS;
  private ignoring = false;
  /** Polls in a row that could not read everything. */
  private failedReads = 0;
  private readonly positions = new Map<string, Position>();
  /**
   * The newest queued time of each channel, with what was queued of it: an older line is never
   * queued after it, nor the same one again.
   */
  private readonly newest = new Map<string, { time: string; lines: Set<string> }>();
  private queue: IngestEventDto[] = [];
  private sent = 0;
  /** Whose logs are read. */
  private listeners: readonly number[] = [];
  private running: Promise<SendReport> | null = null;

  constructor(
    private readonly folder: LogFolder,
    private readonly api: IngestApi,
    /** The intel channels as saved now; null when they cannot be read. */
    private readonly savedChannels: () => Promise<readonly string[] | null>,
    /** Whose intel it is. */
    private readonly characterId: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Reads what is new and sends it, from the logs of `listeners`. A call during a poll gets that poll's report. */
  poll(
    intelChannels: readonly string[],
    minutes: number,
    isActive = () => true,
    listeners: readonly number[] = [this.characterId],
  ): Promise<SendReport> {
    this.listeners = listeners;
    this.wanted = lowerCased(intelChannels);
    this.running ??= this.readAndSend(minutes, isActive).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async readAndSend(minutes: number, isActive: () => boolean): Promise<SendReport> {
    const watching = new Map<string, string>();
    const lines: IngestEventDto[] = [];
    /** Lines added to a file since its last read: written just now. */
    const added: IngestEventDto[] = [];
    let readFailed = !(await this.list());

    for (const { fileName, characterId } of this.wanted.size === 0 ? [] : this.files) {
      try {
        const header = await this.header(fileName);
        // Whatever the settings say, no line of Local is read.
        if (header === null || header.isLocal) continue;
        const { channel } = header;
        if (!this.wanted.has(channel.toLowerCase())) continue;
        watching.set(channel.toLowerCase(), channel);
        const readBefore = this.positions.has(fileName);
        for (const line of parseChatLines(await this.readNew(fileName))) {
          const event = { kind: "chat" as const, channel, characterId, ...line };
          lines.push(event);
          if (readBefore) added.push(event);
        }
      } catch {
        // The game may be writing the file at this moment: the next poll reads it.
        readFailed = true;
      }
    }

    // Lines written just now, and all older than the reports shown: the PC's clock is off.
    const oldest = this.now().getTime() - minutes * 60_000;
    if (added.length > 0 && added.every((line) => Date.parse(line.timestamp) < oldest)) {
      this.ignoring = true;
    }
    this.enqueue(lines, minutes);
    await this.send(isActive);
    // A failure is over once nothing waits to be sent again; being logged out is not.
    const sendProblem =
      this.sendProblem === "send" && this.queue.length === 0 ? null : this.sendProblem;
    this.failedReads = readFailed ? this.failedReads + 1 : 0;
    const revoked = readFailed && !(await this.folder.mayRead().catch(() => false));
    return {
      watching: [...watching.values()],
      sent: this.sent,
      problem: revoked
        ? "permission"
        : (sendProblem ?? (this.failedReads > 1 ? "read" : this.ignoring ? "ignored" : null)),
    };
  }

  /** Lists the folder when it is time to; false when that failed. */
  private async list(): Promise<boolean> {
    const now = this.now().getTime();
    if (this.wanted.size === 0 || now - this.listedAt < LIST_EVERY_MS) return true;
    const fileNames = await this.folder.fileNames().catch(() => null);
    if (fileNames === null) return false;
    this.listedAt = now;
    this.files = fileNames.flatMap((fileName) => {
      const file = parseLogFileName(fileName);
      if (file === null || !this.listeners.includes(file.characterId)) return [];
      if (isLocalChannel(file.prefix)) return [];
      if (now - file.startedAt > WATCHED_MAX_AGE_MS) return [];
      return [{ fileName, characterId: file.characterId }];
    });
    return true;
  }

  private async header(fileName: string): Promise<LogHeader | null> {
    const known = this.headers.get(fileName);
    if (known !== undefined) return known;
    const header = await readLogHeader(this.folder, fileName);
    if (header !== null) this.headers.set(fileName, header);
    return header;
  }

  /**
   * The complete lines added since the last read. A last line without its line break may be half
   * written: it is taken once the file has stopped growing.
   */
  private async readNew(fileName: string): Promise<string> {
    const file = await this.folder.open(fileName);
    const position = this.positions.get(fileName) ?? { offset: 0, size: -1 };
    const start = file.size < position.offset ? 0 : position.offset;
    const settled = file.size === position.size;
    const range = await file.readRange({ start, completeLines: !settled });
    this.positions.set(fileName, { offset: range.nextOffset, size: file.size });
    return range.text;
  }

  private enqueue(lines: IngestEventDto[], minutes: number): void {
    const oldest = this.now().getTime() - minutes * 60_000;
    const current = (line: IngestEventDto) => Date.parse(line.timestamp) >= oldest;
    // Lines that waited too long while the server was away are dropped too.
    this.queue = this.queue.filter(current);
    // ISO times of one form sort as text.
    lines.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    for (const line of lines.filter(current)) {
      // The server ignores longer lines anyway, and they would swell the request.
      if (line.text.length > INGEST_TEXT_MAX_LENGTH) continue;
      if (line.speaker.length > INGEST_NAME_MAX_LENGTH) continue;
      const key = line.channel.toLowerCase();
      const newest = this.newest.get(key);
      if (newest !== undefined && line.timestamp < newest.time) continue;
      const lines = newest?.time === line.timestamp ? newest.lines : new Set<string>();
      const said = JSON.stringify([line.speaker, line.text]);
      if (lines.has(said)) continue;
      this.newest.set(key, { time: line.timestamp, lines: lines.add(said) });
      this.queue.push(line);
    }
  }

  private deferRetry(): void {
    this.retryAt = this.now().getTime() + this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_MS);
  }

  private async send(isActive: () => boolean): Promise<void> {
    this.dropUnwanted();
    // A channel may have been removed elsewhere while nothing could be sent: ask before going on.
    if (!isActive() || this.queue.length === 0 || this.now().getTime() < this.retryAt) return;
    if (this.sendProblem !== null) {
      const channels = await this.savedChannels().catch(() => null);
      if (channels === null) {
        this.deferRetry();
        return;
      }
      this.wanted = lowerCased(channels);
    }
    while (isActive()) {
      this.dropUnwanted();
      const batch = this.queue.slice(0, INGEST_EVENTS_MAX);
      if (batch.length === 0) return;
      const result = await this.api.post(batch, this.characterId).catch(() => null);
      if (result?.kind !== "ok") {
        this.sendProblem = result?.code === "unauthorized" ? "loggedOut" : "send";
        this.deferRetry();
        return;
      }
      this.sendProblem = null;
      this.retryAt = 0;
      this.retryDelay = FIRST_RETRY_MS;
      this.queue = this.queue.slice(batch.length);
      const { accepted, duplicates } = result.value;
      this.sent += accepted;
      this.ignoring = accepted + duplicates === 0;
    }
  }

  /** Lines of a channel that is no longer an intel channel are not sent. */
  private dropUnwanted(): void {
    this.queue = this.queue.filter((line) => this.wanted.has(line.channel.toLowerCase()));
  }
}
