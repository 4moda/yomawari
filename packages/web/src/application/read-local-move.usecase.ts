import {
  isLocalChannel,
  parseLocalMoves,
  parseLogFileName,
  selectLocalLog,
  type LocalMove,
} from "../domain/chat-log.service";
import { decodeLog } from "./list-chat-channels.usecase";
import type { LogFolder } from "./log-folder.port";

const HEADER_BYTES = 4096;
const TAIL_BYTES = 65536;

export type LocalMoveResult =
  | { readonly status: "move"; readonly move: LocalMove }
  | { readonly status: "permission" | "missing" | "unrecognized" | "read" | "stale" };

/** Reads only a bounded tail from a verified Local log. No chat content leaves this function. */
export async function readLocalMove(
  folder: LogFolder,
  characterId: number,
  isActive: () => boolean,
): Promise<LocalMoveResult> {
  const result = await read(folder, characterId, isActive);
  return isActive() ? result : { status: "stale" };
}

async function read(
  folder: LogFolder,
  characterId: number,
  isActive: () => boolean,
  prelisted?: { readonly names: readonly string[]; readonly listener: string },
): Promise<LocalMoveResult> {
  const stale = (): LocalMoveResult => ({ status: "stale" });
  try {
    if (!isActive()) return stale();
    if (!(await folder.mayRead())) return { status: "permission" };
    const names = prelisted?.names ?? (await folder.fileNames());
    let newest: { name: string; time: number } | undefined;
    let ambiguous = false;
    let count = 0;
    for (const name of names) {
      if (!isActive()) return stale();
      const metadata = parseLogFileName(name);
      if (
        metadata === null ||
        metadata.characterId !== characterId ||
        !isLocalChannel(metadata.prefix)
      )
        continue;
      if (!Number.isFinite(metadata.startedAt)) return { status: "unrecognized" };
      count++;
      if (newest === undefined || metadata.startedAt > newest.time) {
        newest = { name, time: metadata.startedAt };
        ambiguous = false;
      } else if (metadata.startedAt === newest.time) {
        ambiguous = true;
      }
    }
    if (!isActive()) return stale();
    if (newest === undefined) return { status: "missing" };
    if (ambiguous) return { status: "unrecognized" };
    const file = await folder.read(newest.name);
    const bytes = await file.slice(0, HEADER_BYTES).arrayBuffer();
    const prefix = decodeLog(bytes.slice(0, bytes.byteLength & ~1));
    const candidates = [{ name: newest.name, headerPrefix: prefix }];
    const selected = selectLocalLog(candidates, characterId);
    if (selected === null) return { status: count > 1 ? "unrecognized" : "missing" };
    if (prelisted && !matchesListener(prefix, prelisted.listener))
      return { status: "unrecognized" };
    if (!isActive()) return stale();
    if (file.size % 2 !== 0) return { status: "unrecognized" };
    const end = file.size;
    const start = Math.max(0, end - TAIL_BYTES);
    let tail = decodeLog(await file.slice(start, end).arrayBuffer());
    if (start > 0) {
      const delimiter = tail.indexOf("\n");
      if (delimiter < 0) return { status: "unrecognized" };
      tail = tail.slice(delimiter + 1);
    }
    if (!tail.endsWith("\n")) return { status: "unrecognized" };
    let move: LocalMove | undefined;
    for (const row of tail.split("\n").slice(0, -1)) {
      const parsed = parseLocalMoves(`${row}\n`)[0];
      if (parsed !== undefined) {
        move = parsed;
      } else if (move !== undefined) {
        // Only a narrow, complete English player row is safe to ignore. System-like
        // speakers and other formats may represent an unrecognized movement.
        const chat =
          /^\uFEFF*\[ (\d{4})\.(\d{2})\.(\d{2}) (\d{2}:\d{2}:\d{2}) \] ([A-Za-z0-9][A-Za-z0-9 ' -]*[A-Za-z0-9]|[A-Za-z0-9]) > ([^\r\n]+)\r?$/.exec(
            row,
          );
        const speaker = chat?.[5]?.toLowerCase() ?? "";
        const timestamp = `${String(chat?.[1])}-${String(chat?.[2])}-${String(chat?.[3])}T${String(chat?.[4])}Z`;
        const time = Date.parse(timestamp);
        if (
          chat === null ||
          !Number.isFinite(time) ||
          new Date(time).toISOString() !== timestamp.replace("Z", ".000Z") ||
          /\b(?:system|eve|ccp)\b/i.test(speaker)
        ) {
          // Invalidate the pending move; only a later verified movement can reestablish it.
          move = undefined;
        }
      }
    }
    if (!isActive()) return stale();
    if (!(await folder.mayRead())) return { status: "permission" };
    if (!isActive()) return stale();
    if (prelisted && move && Date.parse(move.timestamp) < newest.time)
      return { status: "unrecognized" };
    return move === undefined ? { status: "unrecognized" } : { status: "move", move };
  } catch {
    if (!isActive()) return stale();
    return { status: (await folder.mayRead().catch(() => false)) ? "read" : "permission" };
  }
}

const ROSTER_LOCAL_MAX_AGE_MS = 5 * 60_000;
const MAX_LOCAL_ROSTER = 8;

function matchesListener(prefix: string, expected: string): boolean {
  const listeners: string[] = [];
  for (const row of prefix.split("\n").slice(0, -1)) {
    if (/^\uFEFF*\[ \d{4}\.\d{2}\.\d{2} /.test(row)) break;
    const listener = /^\uFEFF*[ \t]*Listener:[ \t]*(.*)$/.exec(row.replace(/\r$/, ""))?.[1];
    if (listener !== undefined) listeners.push(listener.trim());
  }
  return listeners.length === 1 && listeners[0] === expected;
}

export interface RosterLocalPosition {
  readonly characterId: number;
  readonly systemId: number;
  readonly expiresAt: number;
}

/** Browser-only, for the checked account roster with current positive online proof. */
export async function readRosterLocalPositions(
  folder: LogFolder,
  onlineMembers: readonly { readonly characterId: number; readonly characterName: string }[],
  systems: readonly { readonly id: number; readonly name: string }[],
  isActive: () => boolean,
  now: () => number = Date.now,
): Promise<readonly RosterLocalPosition[]> {
  if (onlineMembers.length === 0 || onlineMembers.length > MAX_LOCAL_ROSTER || !isActive())
    return [];
  try {
    if (!(await folder.mayRead()) || !isActive()) return [];
    const names = await folder.fileNames();
    const positions: RosterLocalPosition[] = [];
    for (const { characterId, characterName } of onlineMembers) {
      if (!isActive()) return [];
      const result = await read(folder, characterId, isActive, { names, listener: characterName });
      if (result.status === "permission" || result.status === "stale") return [];
      if (result.status !== "move") continue;
      const movedAt = Date.parse(result.move.timestamp);
      const expiresAt = movedAt + ROSTER_LOCAL_MAX_AGE_MS;
      const observed = now();
      if (!(movedAt <= observed && expiresAt > observed)) continue;
      // Resolve against the static universe, not an alias or a different pilot's location.
      const resolved = systems.filter(({ name }) => name === result.move.system);
      if (resolved.length !== 1 || resolved[0] === undefined) continue;
      positions.push({ characterId, systemId: resolved[0].id, expiresAt });
    }
    return isActive() && (await folder.mayRead()) && isActive()
      ? positions.filter(({ expiresAt }) => expiresAt > now())
      : [];
  } catch {
    return [];
  }
}
