import {
  isLocalChannel,
  lastLocalMove,
  learnMoveWording,
  localLogKind,
  parseLogFileName,
  type LocalMove,
  type SystemNames,
} from "../domain/chat-log.service";
import type { LogFile, LogFolder } from "./log-folder.port";

const HEADER_BYTES = 4096;
const TAIL_BYTES = 65536;

export type LocalMoveResult =
  | { readonly status: "move"; readonly move: LocalMove }
  | { readonly status: "permission" | "missing" | "unrecognized" | "read" | "stale" };

/** Reads only a bounded tail from a verified Local log. No chat content leaves this function. */
export async function readLocalMove(
  folder: LogFolder,
  characterId: number,
  systems: SystemNames,
  isActive: () => boolean,
): Promise<LocalMoveResult> {
  const result = await read(folder, characterId, systems, isActive);
  return isActive() ? result : { status: "stale" };
}

async function read(
  folder: LogFolder,
  characterId: number,
  systems: SystemNames,
  isActive: () => boolean,
  prelisted?: { readonly names: readonly string[]; readonly listener: string },
): Promise<LocalMoveResult> {
  const stale = (): LocalMoveResult => ({ status: "stale" });
  try {
    if (!isActive()) return stale();
    if (!(await folder.mayRead())) return { status: "permission" };
    const names = prelisted?.names ?? (await folder.fileNames());
    const newest = await newestLocalLog(folder, names, characterId, isActive);
    if (!isActive()) return stale();
    if (typeof newest === "string") return { status: newest };
    const { file, start: prefix } = newest;
    if (prelisted && !matchesListener(prefix, prelisted.listener))
      return { status: "unrecognized" };
    if (!isActive()) return stale();
    if (file.hasPartialChar) return { status: "unrecognized" };
    const range = await file.readRange({ maxBytes: TAIL_BYTES, fromEnd: true });
    let tail = range.text;
    if (range.skippedStart) {
      const delimiter = tail.indexOf("\n");
      if (delimiter < 0) return { status: "unrecognized" };
      tail = tail.slice(delimiter + 1);
    }
    if (!tail.endsWith("\n")) return { status: "unrecognized" };
    const wording = learnMoveWording(prefix, systems);
    const move = wording && lastLocalMove(tail, wording, systems);
    if (!isActive()) return stale();
    if (!(await folder.mayRead())) return { status: "permission" };
    if (!isActive()) return stale();
    if (prelisted && move && Date.parse(move.timestamp) < newest.startedAt)
      return { status: "unrecognized" };
    return move === null ? { status: "unrecognized" } : { status: "move", move };
  } catch {
    if (!isActive()) return stale();
    return { status: (await folder.mayRead().catch(() => false)) ? "read" : "permission" };
  }
}

interface LocalLog {
  readonly file: LogFile;
  readonly startedAt: number;
  readonly start: string;
}

/** The logs known to be another channel, so that they are opened once and not at every read. */
const otherChannels = new WeakMap<LogFolder, Set<string>>();

/** The character's newest Local log. Reads the headers of the character's newer logs to find it. */
async function newestLocalLog(
  folder: LogFolder,
  names: readonly string[],
  characterId: number,
  isActive: () => boolean,
): Promise<LocalLog | "missing" | "unrecognized"> {
  const others = otherChannels.get(folder) ?? new Set();
  otherChannels.set(folder, others);
  const logs = names
    .flatMap((name) => {
      const log = parseLogFileName(name);
      return log?.characterId === characterId && Number.isFinite(log.startedAt) && !others.has(name)
        ? [{ name, ...log }]
        : [];
    })
    .sort((a, b) => b.startedAt - a.startedAt);
  let newest: LocalLog | undefined;
  for (const { name, prefix, startedAt } of logs) {
    if (newest !== undefined && startedAt < newest.startedAt) break;
    if (!isActive()) break;
    const file = await folder.open(name);
    const { text: start } = await file.readRange({ start: 0, maxBytes: HEADER_BYTES });
    const kind = localLogKind(start);
    if (kind === "other") others.add(name);
    // An older log would give an old place while the new Local is only starting.
    else if (kind === "incomplete" && isLocalChannel(prefix)) return "unrecognized";
    else if (kind === "local") {
      if (newest !== undefined) return "unrecognized"; // Two from the same second.
      newest = { file, startedAt, start };
    }
  }
  return newest ?? "missing";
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
    const systemNames = new Set(systems.map(({ name }) => name));
    for (const { characterId, characterName } of onlineMembers) {
      if (!isActive()) return [];
      const result = await read(folder, characterId, systemNames, isActive, {
        names,
        listener: characterName,
      });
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
