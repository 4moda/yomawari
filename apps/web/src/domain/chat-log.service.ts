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
/** The Local channel, by the client's language. It is never read (ADR 0015). */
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

/** The `Channel Name:` of a log's header; null when the text has none. */
export function channelNameOf(header: string): string | null {
  return CHANNEL_NAME.exec(header)?.[1] ?? null;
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
