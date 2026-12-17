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

export interface LocalMove {
  readonly timestamp: string;
  readonly system: string;
}

/** A candidate is supplied by the caller; this service never opens files. */
export interface LocalLogCandidate {
  readonly name: string;
  /** A decoded leading prefix, at most 4096 characters, ending on a complete line. */
  readonly headerPrefix: string;
}

function validUtc(timestamp: string): boolean {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) && new Date(time).toISOString() === timestamp.replace("Z", ".000Z");
}

/** Select the newest matching Local file, with its name as a deterministic tie-breaker. */
export function selectLocalLog(
  candidates: readonly LocalLogCandidate[],
  characterId: number,
): string | null {
  if (!Number.isSafeInteger(characterId) || characterId <= 0) return null;
  const matches = candidates.flatMap((candidate) => {
    const file = parseLogFileName(candidate.name);
    if (
      file === null ||
      !isLocalChannel(file.prefix) ||
      !Number.isSafeInteger(file.characterId) ||
      file.characterId !== characterId ||
      !Number.isFinite(file.startedAt)
    )
      return [];
    const date = candidate.name.match(/_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_\d+\.txt$/);
    if (
      date === null ||
      !validUtc(
        `${String(date[1])}-${String(date[2])}-${String(date[3])}T${String(date[4])}:${String(date[5])}:${String(date[6])}Z`,
      )
    )
      return [];
    // Only complete leading lines can establish identity; chat content is never metadata.
    const prefix = candidate.headerPrefix.slice(0, 4096);
    const rows = prefix.split("\n");
    const partial = rows.pop() ?? "";
    // Do not accept a header whose last metadata line may still be written.
    if (partial !== "" && !rows.some((row) => /^\uFEFF*\[ \d{4}\.\d{2}\.\d{2} /.test(row)))
      return [];
    const header: string[] = [];
    for (const row of rows) {
      if (/^\uFEFF*\[ \d{4}\.\d{2}\.\d{2} /.test(row)) break;
      header.push(row.replace(/\r$/, ""));
    }
    const ids = header.filter((row) => /^\uFEFF*[ \t]*Channel ID:/.test(row));
    const names = header.filter((row) => /^\uFEFF*[ \t]*Channel Name:/.test(row));
    if (
      ids.length !== 1 ||
      names.length !== 1 ||
      !/^\uFEFF*[ \t]*Channel ID:[ \t]*local[ \t]*$/.test(ids[0] ?? "") ||
      !/^\uFEFF*[ \t]*Channel Name:[ \t]*\S(?:.*\S)?[ \t]*$/.test(names[0] ?? "")
    )
      return [];
    return [{ candidate, startedAt: file.startedAt }];
  });
  matches.sort(
    (a, b) =>
      b.startedAt - a.startedAt ||
      (a.candidate.name < b.candidate.name ? -1 : a.candidate.name > b.candidate.name ? 1 : 0),
  );
  return matches[0]?.candidate.name ?? null;
}

/** Extract only complete English system movement lines, in their original order. */
export function parseLocalMoves(text: string): LocalMove[] {
  const moves: LocalMove[] = [];
  for (const row of text.split("\n").slice(0, -1)) {
    const match =
      /^\uFEFF*\[ (\d{4})\.(\d{2})\.(\d{2}) (\d{2}:\d{2}:\d{2}) \] EVE System > Channel changed to Local : ([A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]|[A-Za-z0-9])\r?$/.exec(
        row,
      );
    if (match === null) continue;
    const timestamp = `${String(match[1])}-${String(match[2])}-${String(match[3])}T${String(match[4])}Z`;
    if (validUtc(timestamp)) moves.push({ timestamp, system: match[5] ?? "" });
  }
  return moves;
}
