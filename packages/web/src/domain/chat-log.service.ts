// How the game writes its chat logs (Documents\EVE\logs\Chatlogs). The files are UTF-16LE; reading
// and decoding them is the caller's job.

export interface LogFileName {
  /** The name's first part: the channel, as far as a file name can spell it. */
  readonly prefix: string;
  /** When the game session's file was made (UTC); NaN for an impossible date. */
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
const CHAT_ROW_START = /^\uFEFF*\[ \d{4}\.\d{2}\.\d{2} /;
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
  const started = `${String(year)}-${String(month)}-${String(day)}T${String(hour)}:${String(minute)}:${String(second)}Z`;
  const startedAt = validUtc(started) ? Date.parse(started) : NaN;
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

export interface LocalMove {
  readonly timestamp: string;
  readonly system: string;
}

function validUtc(timestamp: string): boolean {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) && new Date(time).toISOString() === timestamp.replace("Z", ".000Z");
}

/**
 * Whether a log is Local, by its header alone: the file name and the channel name depend on the
 * client's language. "incomplete" while the game may still be writing the header.
 */
export function localLogKind(start: string): "local" | "other" | "incomplete" {
  const rows = start.split("\n");
  const partial = rows.pop() ?? "";
  const firstChat = rows.findIndex((row) => CHAT_ROW_START.test(row));
  if (firstChat < 0 && partial !== "") return "incomplete";
  // Only the lines before the chat: what somebody said is never the header.
  const header = firstChat < 0 ? rows : rows.slice(0, firstChat);
  const ids = header.filter((row) => /^\uFEFF*[ \t]*Channel ID:/.test(row));
  const names = header.filter((row) => /^\uFEFF*[ \t]*Channel Name:[ \t]*\S/.test(row));
  if (firstChat < 0 && (ids.length === 0 || names.length === 0)) return "incomplete";
  const local = /^\uFEFF*[ \t]*Channel ID:[ \t]*local[ \t]*\r?$/.test(ids[0] ?? "");
  return local && ids.length === 1 && names.length === 1 ? "local" : "other";
}

/** How this log says that the character came to a system, in the language of the client. */
export interface MoveWording {
  readonly speaker: string;
  readonly before: string;
  readonly after: string;
}

/** The names of all systems, as in the universe file. */
export type SystemNames = Pick<ReadonlySet<string>, "has">;

/**
 * Learns the wording from the first line of a Local log, where the game names the system the
 * character is in. So no language needs its own pattern. Null when the first line is something
 * else: a player's line must never become the wording.
 */
export function learnMoveWording(start: string, systems: SystemNames): MoveWording | null {
  const row = start
    .split("\n")
    .slice(0, -1)
    .find((line) => CHAT_ROW_START.test(line));
  const match = CHAT_LINE.exec(row?.replace(/\r$/, "") ?? "");
  const [, , , , , speaker = "", text = ""] = match ?? [];
  // "EVE System", "EVE システム": the game's own name stays in the speaker.
  if (!speaker.includes("EVE")) return null;
  const found = lastSystemIn(text, systems);
  if (found === null || found.start === 0) return null;
  return { speaker, before: text.slice(0, found.start), after: text.slice(found.end) };
}

/** Where the last system name stands in the text, as a word of its own. */
function lastSystemIn(text: string, systems: SystemNames) {
  const inName = (i: number) => /[A-Za-z0-9-]/.test(text.charAt(i));
  let last: { readonly start: number; readonly end: number } | null = null;
  for (let start = 0; start < text.length; start++) {
    if (!inName(start) || (start > 0 && inName(start - 1))) continue;
    // The longest first: a name may start with another one.
    for (let end = text.length; end > start; end--) {
      if (inName(end) || !systems.has(text.slice(start, end))) continue;
      last = { start, end };
      start = end;
      break;
    }
  }
  return last;
}

/**
 * The last move in complete lines of a log. Null when there is none, or when the last one is to a
 * system that is not on the map: then an earlier one is no longer true.
 */
export function lastLocalMove(
  text: string,
  { speaker, before, after }: MoveWording,
  systems: SystemNames,
): LocalMove | null {
  for (const row of text.split("\n").slice(0, -1).reverse()) {
    const match = CHAT_LINE.exec(row.replace(/\r$/, ""));
    if (match === null) continue;
    const [, year, month, day, time, by, said = ""] = match;
    if (by !== speaker || !said.startsWith(before) || !said.endsWith(after)) continue;
    const system = said.slice(before.length, said.length - after.length);
    const timestamp = `${String(year)}-${String(month)}-${String(day)}T${String(time)}Z`;
    return systems.has(system) && validUtc(timestamp) ? { timestamp, system } : null;
  }
  return null;
}
