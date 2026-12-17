import type { z } from "zod";
import type { KillmailObservedFrame } from "./killmail-observed.client";
import type { latestSchema } from "./recent-kills.client";

type Latest = z.output<typeof latestSchema> & { readonly lastSequence: number };
type Kill = Latest["killmails"][number];
type LiveKill = {
  readonly kill: Kill;
  readonly names: Latest["names"];
  readonly tickers: Latest["tickers"];
};

export interface KillmailStreamState {
  readonly snapshot: Latest | null;
  readonly live: ReadonlyMap<number, LiveKill>;
  readonly received: ReadonlySet<number>;
  readonly omitted: ReadonlyMap<number, number>;
  readonly knownLast: number | null;
}

export const emptyKillmailStream: KillmailStreamState = {
  snapshot: null,
  live: new Map(),
  received: new Set(),
  omitted: new Map(),
  knownLast: null,
};

type StreamAction =
  | { readonly type: "snapshot"; readonly snapshot: Latest }
  | { readonly type: "observed"; readonly frame: KillmailObservedFrame };

export function reduceKillmailStream(
  state: KillmailStreamState,
  action: StreamAction,
): KillmailStreamState {
  const live = new Map(state.live);
  const received = new Set(state.received);
  const omitted = new Map(state.omitted);
  let snapshot = state.snapshot;
  let knownLast = state.knownLast;

  if (action.type === "snapshot") {
    snapshot = action.snapshot;
    knownLast = snapshot.lastSequence;
    // A snapshot can lag notifications already counted as contiguous.
    for (const { kill } of live.values()) {
      if (kill.sequence <= knownLast) live.delete(kill.id);
    }
    for (const sequence of received) {
      if (sequence <= knownLast) received.delete(sequence);
    }
    for (const [id, sequence] of omitted) {
      if (sequence <= knownLast) omitted.delete(id);
    }
  } else {
    const { killmails, names, tickers } = action.frame;
    const snapshotLast = snapshot?.lastSequence ?? -1;
    for (const kill of killmails) {
      if (kill.sequence <= snapshotLast) continue;
      const previous = live.get(kill.id);
      if (previous === undefined || previous.kill.sequence < kill.sequence) {
        live.set(kill.id, { kill, names, tickers });
      }
      if ((omitted.get(kill.id) ?? Infinity) <= kill.sequence) omitted.delete(kill.id);
      received.add(kill.sequence);
    }
    for (const { id, sequence } of action.frame.omitted ?? []) {
      if (sequence <= snapshotLast) continue;
      if (sequence > (live.get(id)?.kill.sequence ?? -1)) {
        omitted.set(id, Math.max(sequence, omitted.get(id) ?? -1));
      }
      received.add(sequence);
    }
  }
  if (knownLast !== null) {
    while (received.has(knownLast + 1)) knownLast += 1;
  }
  return { snapshot, live, received, omitted, knownLast };
}

export function needsKillmailSnapshot(state: KillmailStreamState): boolean {
  if (state.knownLast === null || state.omitted.size > 0) return true;
  const knownLast = state.knownLast;
  return [...state.received].some((sequence) => sequence > knownLast);
}

export function mergedLatestKillmails(state: KillmailStreamState): Latest | null {
  if (state.snapshot === null) return null;
  const { snapshot } = state;
  const kills = new Map<number, Kill>();
  const names = { ...snapshot.names };
  const tickers = { ...snapshot.tickers };
  for (const kill of snapshot.killmails) {
    if (kill.sequence > (kills.get(kill.id)?.sequence ?? -1)) kills.set(kill.id, kill);
  }
  const live = [...state.live.values()].sort((a, b) => a.kill.sequence - b.kill.sequence);
  for (const entry of live) {
    if (entry.kill.sequence <= (kills.get(entry.kill.id)?.sequence ?? -1)) continue;
    kills.set(entry.kill.id, entry.kill);
    Object.assign(names, entry.names);
    Object.assign(tickers, entry.tickers);
  }
  const killmails = [...kills.values()].sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.id - a.id,
  );
  return { ...snapshot, names, tickers, killmails };
}
