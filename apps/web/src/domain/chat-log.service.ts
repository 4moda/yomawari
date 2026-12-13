// How the game writes its chat logs (Documents\EVE\logs\Chatlogs). The files are UTF-16LE; reading
// and decoding them is the caller's job.

export interface LogFileName {
  /** The name's first part: the channel, as far as a file name can spell it. */
  readonly prefix: string;
  /** When the game session's file was made (UTC). */
  readonly startedAt: number;
  readonly characterId: number;
}

export interface ChatLine {
  /** ISO 8601 in UTC, to the second. */
  readonly timestamp: string;
  readonly speaker: string;
  readonly text: string;
}

const FILE_NAME = /^(.+)_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_(\d+)\.txt$/;
// The game often writes a byte order mark (U+FEFF) in front of each line, not only of the file.
const CHAT_LINE = /^\uFEFF*\[ (\d{4})\.(\d{2})\.(\d{2}) (\d{2}:\d{2}:\d{2}) \] (.+?) > (.*)$/;
// The end of the line is required: a header still being written would give half a name.
const CHANNEL_NAME = /Channel Name:[ \t]*([^\r\n]*[^\s])[ \t]*\r?\n/;
// Local has this ID in every client language; its name differs.
const LOCAL_ID = /Channel ID:[ \t]*local[ \t]*\r?\n/;
/** Names of Local, for what is known before the header. Local is never read (ADR 0015). */
const LOCAL_NAMES = new Set(["local", "ローカル"]);

/** Null for a file that is not a chat log of one character. */
export function parseLogFileName(name: string): LogFileName | null {
  const match = FILE_NAME.exec(name);
  if (match === null) return null;
  const [, prefix = "", year, month, day, hour, minute, second, characterId] = match;
  const startedAt = Date.parse(
    `${String(year)}-${String(month)}-${String(day)}T${String(hour)}:${String(minute)}:${String(second)}Z`,
  );
  return { prefix, startedAt, characterId: Number(characterId) };
}

export function isLocalChannel(channel: string): boolean {
  return LOCAL_NAMES.has(channel.trim().toLowerCase());
}

export interface LogHeader {
  readonly channel: string;
  /** Local, by the channel's ID or its name. */
  readonly isLocal: boolean;
}

/** What a log's header says; null while it has no complete `Channel Name:` line. */
export function parseLogHeader(text: string): LogHeader | null {
  const channel = CHANNEL_NAME.exec(text)?.[1];
  if (channel === undefined) return null;
  return { channel, isLocal: LOCAL_ID.test(text) || isLocalChannel(channel) };
}

/** The chat lines in a part of a log; everything else (the header, blank lines) is left out. */
export function parseChatLines(text: string): ChatLine[] {
  const lines: ChatLine[] = [];
  for (const row of text.split("\n")) {
    const match = CHAT_LINE.exec(row.replace(/\r$/, ""));
    if (match === null) continue;
    const [, year, month, day, time, speaker = "", said = ""] = match;
    const timestamp = `${String(year)}-${String(month)}-${String(day)}T${String(time)}Z`;
    // The server refuses a whole request for one impossible time.
    if (Number.isNaN(Date.parse(timestamp))) continue;
    lines.push({ timestamp, speaker, text: said });
  }
  return lines;
}
