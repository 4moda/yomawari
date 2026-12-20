import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import type { IntelStatus } from "@yomawari/shared/domain/intel/intel-report.value";
import {
  isLocalChannel,
  parseChatLines,
  parseLogFileName,
  parseLogHeader,
} from "../domain/chat-log.service";
import { decodeLog } from "./list-chat-channels.usecase";
import type { LogFolder } from "./log-folder.port";

const MAX_FILE_AGE_MS = 48 * 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const HEADER_BYTES = 4_096;
const TAIL_BYTES = 32_768;
const MAX_FILES = 16;
const MAX_CURSORS = 64;
const MAX_REPORTS = 50;

interface MonitoredCharacter {
  readonly characterId: number;
  readonly characterName: string;
}

export interface RosterIntelReport {
  /** Opaque, session-local rendering identity; unrelated to chat contents. */
  readonly id: number;
  readonly observerIds: readonly number[];
  readonly systemId: number;
  readonly observedAt: string;
  readonly status: IntelStatus;
  readonly count: number | null;
}

interface RosterIntelObserverAppend {
  readonly eventId: number;
  readonly observerId: number;
}

export interface RosterIntelScan {
  readonly reports: readonly RosterIntelReport[];
  readonly newlyAppendedIds: readonly number[];
  /** New listeners from live appends to previously read events, not from baselines. */
  readonly lateObserverAppends: readonly RosterIntelObserverAppend[];
}

type ScanResult =
  | ({ readonly kind: "ok" } & RosterIntelScan)
  | { readonly kind: "permission" | "limit" | "read" | "stale" };

const normalize = (value: string) => value.trim().toLowerCase();
const NO_NAMES = new Set<string>();

/** Equality-only keys never leave this reader or go into persisted storage. */
type Observation = Omit<RosterIntelReport, "id" | "observerIds"> & {
  readonly key: string;
  readonly observerId: number;
  readonly appended: boolean;
};

interface StreamEntry {
  readonly key: string;
  readonly report: RosterIntelReport;
}

function verifiedChannel(prefix: string, channel: string, listener: string): string | null {
  const lines = [];
  for (const row of prefix.split("\n").slice(0, -1)) {
    if (/^\uFEFF*\[ \d{4}\.\d{2}\.\d{2} /.test(row)) break;
    lines.push(row.replace(/\r$/, ""));
  }
  const header = parseLogHeader(lines.join("\n") + "\n");
  const listenerField = /^\uFEFF*[ \t]*Listener:[ \t]*(.*)$/;
  const listeners = lines.flatMap((line) => {
    const found = listenerField.exec(line)?.[1];
    return found === undefined ? [] : [found.trim()];
  });
  const channelNames = lines.filter((line) => /^\uFEFF*[ \t]*Channel Name:/.test(line));
  const trusted =
    header !== null &&
    !header.isLocal &&
    normalize(header.channel) === channel &&
    channelNames.length === 1 &&
    listeners.length === 1 &&
    listeners[0] === listener;
  if (!trusted) return null;
  const ids = lines.filter((line) => /^\uFEFF*[ \t]*Channel ID:/.test(line));
  if (ids.length === 0) return `name:${channel}`;
  if (ids.length !== 1) return null;
  const id = /^\uFEFF*[ \t]*Channel ID:[ \t]*(.*)$/.exec(ids[0] ?? "")?.[1]?.trim();
  if (!id || id.length > 128 || /\p{Cc}/u.test(id) || normalize(id) === "local") return null;
  return `id:${id}`;
}

/**
 * Pair matching copies one-for-one across listeners. A second occurrence in the same listener
 * cannot replace that listener's first. Adding an observer to a prior entry preserves its id.
 */
function mergeStream(
  previous: readonly StreamEntry[],
  observations: readonly Observation[],
  since: number,
  lastId: number,
) {
  const entries = previous.filter(({ report }) => Date.parse(report.observedAt) >= since);
  const byKey = new Map<string, number[]>();
  function remember(key: string, index: number) {
    const indices = byKey.get(key);
    if (indices) indices.push(index);
    else byKey.set(key, [index]);
  }
  for (const [index, { key }] of entries.entries()) remember(key, index);
  let nextId = lastId;
  const appendedIds = new Set<number>();
  const lateObserverAppends: RosterIntelObserverAppend[] = [];
  for (const { key, observerId, appended, ...report } of observations) {
    const index = byKey
      .get(key)
      ?.find((item) => !entries[item]?.report.observerIds.includes(observerId));
    const match = index === undefined ? undefined : entries[index];
    if (match !== undefined && index !== undefined) {
      // If the event is also in a baseline batch, do not treat it as newly seen live Intel.
      if (!appended) appendedIds.delete(match.report.id);
      else if (match.report.id <= lastId)
        lateObserverAppends.push({ eventId: match.report.id, observerId });
      entries[index] = {
        key,
        report: { ...match.report, observerIds: [...match.report.observerIds, observerId] },
      };
    } else {
      remember(key, entries.length);
      const id = ++nextId;
      if (appended) appendedIds.add(id);
      entries.push({ key, report: { ...report, id, observerIds: [observerId] } });
    }
  }
  return {
    entries: entries
      .sort(
        (a, b) =>
          b.report.observedAt.localeCompare(a.report.observedAt) || a.report.id - b.report.id,
      )
      .slice(0, MAX_REPORTS),
    nextId,
    appendedIds,
    lateObserverAppends,
  };
}

/** A bounded, browser-only shared stream for explicitly monitored members. No network or raw output. */
export class ReadRosterIntel {
  private cursors = new Map<string, number>();
  #stream: readonly StreamEntry[] = [];
  private lastId = 0;
  private running = false;

  constructor(
    private readonly folder: LogFolder,
    private readonly interpreter: IntelInterpreter,
    private readonly now: () => number = Date.now,
  ) {}

  async scan(
    monitored: readonly MonitoredCharacter[],
    intelChannels: readonly string[],
    minutes: number,
    signal: AbortSignal,
  ): Promise<ScanResult> {
    const cancelled = () => signal.aborted;
    if (this.running || cancelled()) return { kind: "stale" };
    this.running = true;
    try {
      return await this.read(monitored, intelChannels, minutes, signal);
    } catch {
      return { kind: cancelled() ? "stale" : "read" };
    } finally {
      this.running = false;
    }
  }

  private async read(
    monitored: readonly MonitoredCharacter[],
    intelChannels: readonly string[],
    minutes: number,
    signal: AbortSignal,
  ): Promise<ScanResult> {
    const cancelled = () => signal.aborted;
    if (!(await this.folder.mayRead())) return { kind: "permission" };
    if (cancelled()) return { kind: "stale" };
    const watched = new Map(
      monitored.map(({ characterId, characterName }) => [characterId, characterName]),
    );
    const channels = new Set(intelChannels.map(normalize));
    if (watched.size === 0 || channels.size === 0)
      return { kind: "ok", reports: [], newlyAppendedIds: [], lateObserverAppends: [] };
    const now = this.now();
    const names = await this.folder.fileNames();
    if (cancelled()) return { kind: "stale" };
    const files: { name: string; characterId: number; listener: string; channel: string }[] = [];
    for (const name of new Set(names)) {
      const file = parseLogFileName(name);
      if (
        !file ||
        !Number.isFinite(file.startedAt) ||
        now - file.startedAt > MAX_FILE_AGE_MS ||
        file.startedAt > now + MAX_CLOCK_SKEW_MS ||
        !Number.isSafeInteger(file.characterId)
      )
        continue;
      const listener = watched.get(file.characterId);
      const channel = normalize(file.prefix);
      if (
        listener === undefined ||
        listener.length === 0 ||
        isLocalChannel(channel) ||
        !channels.has(channel)
      )
        continue;
      files.push({ name, characterId: file.characterId, listener, channel });
      if (files.length > MAX_FILES) return { kind: "limit" };
    }
    const observed: Observation[] = [];
    const presentFiles = new Set(files.map(({ name }) => name));
    const cursors = new Map([...this.cursors].filter(([name]) => presentFiles.has(name)));
    for (const { name, characterId, listener, channel } of files) {
      if (cancelled()) return { kind: "stale" };
      const file = await this.folder.read(name);
      if (cancelled()) return { kind: "stale" };
      const end = file.size - (file.size % 2);
      const offset = cursors.get(name);
      if (end === 0 || offset === end) continue;
      const prefix = decodeLog(await file.slice(0, Math.min(end, HEADER_BYTES)).arrayBuffer());
      if (cancelled()) return { kind: "stale" };
      const identity = verifiedChannel(prefix, channel, listener);
      if (identity === null) continue;
      const previous = offset !== undefined && offset <= end ? offset : 0;
      const start = Math.max(previous, end - TAIL_BYTES);
      const appended = offset !== undefined && offset <= end && start === offset;
      let text = decodeLog(await file.slice(start, end).arrayBuffer());
      if (cancelled()) return { kind: "stale" };
      let skipped = 0;
      if (start > previous) {
        const firstComplete = text.indexOf("\n");
        if (firstComplete < 0) continue;
        skipped = firstComplete + 1;
        text = text.slice(skipped);
      }
      const complete = text.lastIndexOf("\n") + 1;
      if (complete === 0) continue;
      cursors.delete(name);
      cursors.set(name, start + (skipped + complete) * 2);
      for (const line of parseChatLines(text.slice(0, complete))) {
        const at = Date.parse(line.timestamp);
        if (
          at < now - minutes * 60_000 ||
          at > now + MAX_CLOCK_SKEW_MS ||
          new Date(at).toISOString() !== line.timestamp.replace("Z", ".000Z")
        )
          continue;
        const parsed = this.interpreter.interpret(
          { time: new Date(at), speaker: line.speaker, text: line.text },
          NO_NAMES,
        );
        if (parsed.kind === "report" && parsed.report.systemId !== null) {
          const { systemId, status, count } = parsed.report;
          observed.push({
            key: JSON.stringify([identity, line.timestamp, line.speaker, line.text]),
            observerId: characterId,
            appended,
            systemId,
            observedAt: line.timestamp,
            status,
            count,
          });
        }
      }
    }
    if (!(await this.folder.mayRead())) return { kind: "permission" };
    if (cancelled()) return { kind: "stale" };
    const updated = mergeStream(this.#stream, observed, now - minutes * 60_000, this.lastId);
    this.cursors = new Map([...cursors].slice(-MAX_CURSORS));
    this.#stream = updated.entries;
    this.lastId = updated.nextId;
    const ids = new Set(this.#stream.map(({ report }) => report.id));
    return {
      kind: "ok",
      reports: this.#stream.map(({ report }) => report),
      newlyAppendedIds: this.#stream.flatMap(({ report }) =>
        updated.appendedIds.has(report.id) ? [report.id] : [],
      ),
      lateObserverAppends: updated.lateObserverAppends.filter(({ eventId }) => ids.has(eventId)),
    };
  }
}
