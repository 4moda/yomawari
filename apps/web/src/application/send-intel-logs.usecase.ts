import {
  INGEST_EVENTS_MAX,
  INGEST_NAME_MAX_LENGTH,
  INGEST_TEXT_MAX_LENGTH,
  type IngestEventDto,
} from "@yomawari/shared/ingest";
import { isLocalChannel, parseChatLines, parseLogFileName } from "../domain/chat-log.service";
import type { IngestApi } from "./ingest-api.port";
import { decodeLog, readChannelName } from "./list-chat-channels.usecase";
import type { LogFolder } from "./log-folder.port";

/**
 * A file started longer ago is no longer written: the game is restarted at the daily downtime.
 */
const WATCHED_MAX_AGE_MS = 48 * 60 * 60_000;

export interface SendReport {
  /** The intel channels that have a log file, as the files spell them. */
  readonly watching: readonly string[];
  /** Lines the server has taken since the start. */
  readonly sent: number;
  /** What went wrong at this poll; null when nothing did. */
  readonly problem: "read" | "send" | "loggedOut" | null;
}

/** How far a file has been read. */
interface Position {
  /** Bytes taken. */
  offset: number;
  /** The file's size at the last poll. */
  size: number;
}

/**
 * Tails the logs of the intel channels and posts their new lines, keeping the sender contract
 * (@yomawari/shared/ingest): the lines of a channel go in time order, and a failed request is sent
 * again before anything newer. The first read of a file takes the last `minutes` minutes of it,
 * so a start and a newly added channel are filled in.
 */
export class IntelLogSender {
  /** Channel names by file name; a file's header does not change. */
  private readonly channelOfFile = new Map<string, string>();
  private readonly positions = new Map<string, Position>();
  /** The newest queued time of each channel; an older line is never queued after it. */
  private readonly newest = new Map<string, string>();
  private queue: IngestEventDto[] = [];
  private sent = 0;
  private running: Promise<SendReport> | null = null;

  constructor(
    private readonly folder: LogFolder,
    private readonly api: IngestApi,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Reads what is new and sends it. A call during a poll gets that poll's report. */
  poll(intelChannels: readonly string[], minutes: number): Promise<SendReport> {
    this.running ??= this.readAndSend(intelChannels, minutes).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async readAndSend(
    intelChannels: readonly string[],
    minutes: number,
  ): Promise<SendReport> {
    const wanted = new Set(intelChannels.map((name) => name.toLowerCase()));
    const watching = new Map<string, string>();
    const lines: IngestEventDto[] = [];
    let readFailed = false;

    const fileNames = wanted.size === 0 ? [] : await this.folder.fileNames().catch(() => null);
    if (fileNames === null) readFailed = true;

    for (const fileName of fileNames ?? []) {
      const file = parseLogFileName(fileName);
      if (file === null || isLocalChannel(file.prefix)) continue;
      if (this.now().getTime() - file.startedAt > WATCHED_MAX_AGE_MS) continue;
      try {
        let channel = this.channelOfFile.get(fileName);
        if (channel === undefined) {
          channel = (await readChannelName(this.folder, fileName)) ?? undefined;
          if (channel === undefined) continue;
          this.channelOfFile.set(fileName, channel);
        }
        if (isLocalChannel(channel) || !wanted.has(channel.toLowerCase())) continue;
        watching.set(channel.toLowerCase(), channel);
        for (const line of parseChatLines(await this.readNew(fileName))) {
          lines.push({ kind: "chat", channel, characterId: file.characterId, ...line });
        }
      } catch {
        // The game may be writing the file at this moment: the next poll reads it.
        readFailed = true;
      }
    }

    this.enqueue(lines, minutes);
    const sendProblem = await this.send();
    return {
      watching: [...watching.values()],
      sent: this.sent,
      problem: sendProblem ?? (readFailed ? "read" : null),
    };
  }

  /**
   * The complete lines added since the last read. A last line without its line break may be half
   * written: it is taken once the file has stopped growing.
   */
  private async readNew(fileName: string): Promise<string> {
    const file = await this.folder.read(fileName);
    const position = this.positions.get(fileName) ?? { offset: 0, size: -1 };
    if (file.size < position.offset) position.offset = 0;
    const settled = file.size === position.size;
    // Whole UTF-16 code units only.
    const end = file.size - (file.size % 2);
    const text = decodeLog(await file.slice(position.offset, end).arrayBuffer());
    const taken = settled ? text.length : text.lastIndexOf("\n") + 1;
    this.positions.set(fileName, { offset: position.offset + taken * 2, size: file.size });
    return text.slice(0, taken);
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
      if (line.timestamp < (this.newest.get(key) ?? "")) continue;
      this.newest.set(key, line.timestamp);
      this.queue.push(line);
    }
  }

  private async send(): Promise<"send" | "loggedOut" | null> {
    while (this.queue.length > 0) {
      const batch = this.queue.slice(0, INGEST_EVENTS_MAX);
      const result = await this.api.post(batch).catch(() => null);
      if (result?.kind !== "ok") {
        return result?.code === "unauthorized" ? "loggedOut" : "send";
      }
      this.queue = this.queue.slice(batch.length);
      this.sent += batch.length;
    }
    return null;
  }
}
