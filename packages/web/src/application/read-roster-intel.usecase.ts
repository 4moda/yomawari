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
export const ROSTER_INTEL_REPORT_LIMIT = 50;

interface MonitoredCharacter {
  readonly characterId: number;
  readonly characterName: string;
}

export interface RosterIntelReport {
  readonly observerId: number;
  readonly systemId: number;
  readonly observedAt: string;
  readonly status: IntelStatus;
  readonly count: number | null;
}

type ScanResult =
  | { readonly kind: "ok"; readonly reports: readonly RosterIntelReport[] }
  | { readonly kind: "permission" | "limit" | "read" | "stale" };

const normalize = (value: string) => value.trim().toLowerCase();
const NO_NAMES = new Set<string>();

function verifiedHeader(prefix: string, channel: string, listener: string): boolean {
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
  return (
    header !== null &&
    !header.isLocal &&
    normalize(header.channel) === channel &&
    channelNames.length === 1 &&
    listeners.length === 1 &&
    listeners[0] === listener
  );
}

/** One manually initiated, bounded read of explicitly selected members. No network or raw output. */
export class ReadRosterIntel {
  private cursors = new Map<string, number>();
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
    if (watched.size === 0 || channels.size === 0) return { kind: "ok", reports: [] };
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
    const reports: RosterIntelReport[] = [];
    const cursors = new Map(this.cursors);
    for (const { name, characterId, listener, channel } of files) {
      if (cancelled()) return { kind: "stale" };
      const file = await this.folder.read(name);
      if (cancelled()) return { kind: "stale" };
      const end = file.size - (file.size % 2);
      const offset = cursors.get(name);
      if (end === 0 || offset === end) continue;
      const prefix = decodeLog(await file.slice(0, Math.min(end, HEADER_BYTES)).arrayBuffer());
      if (cancelled()) return { kind: "stale" };
      if (!verifiedHeader(prefix, channel, listener)) continue;
      const previous = offset !== undefined && offset <= end ? offset : 0;
      const start = Math.max(previous, end - TAIL_BYTES);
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
          reports.push({
            observerId: characterId,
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
    this.cursors = new Map([...cursors].slice(-MAX_CURSORS));
    return {
      kind: "ok",
      reports: reports
        .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
        .slice(0, ROSTER_INTEL_REPORT_LIMIT),
    };
  }
}
