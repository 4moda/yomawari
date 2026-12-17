import type { z } from "zod";
import type { KillmailObservedFrame } from "./killmail-observed.client";
import type { streamSnapshotSchema } from "./recent-kills.client";

type Latest = z.output<typeof streamSnapshotSchema>;
type Kill = Latest["killmails"][number];
type LiveKill = {
  readonly kill: Kill;
  readonly names: Latest["names"];
  readonly tickers: Latest["tickers"];
};

const MAX_BUFFERED = 2048;

export interface KillmailStreamState {
  /** Snapshot used for display. Recovery can rebase to an older cursor. */
  readonly snapshot: Latest | null;
  readonly live: ReadonlyMap<number, LiveKill>;
  readonly received: ReadonlySet<number>;
  readonly omitted: ReadonlyMap<number, number>;
  readonly knownLast: number | null;
  readonly maxReceived: number | null;
  readonly recoveryThrough: number | null;
}

export const emptyKillmailStream: KillmailStreamState = {
  snapshot: null,
  live: new Map(),
  received: new Set(),
  omitted: new Map(),
  knownLast: null,
  maxReceived: null,
  recoveryThrough: null,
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
  let maxReceived = state.maxReceived;
  let recoveryThrough = state.recoveryThrough;

  if (action.type === "snapshot") {
    const lastSequence = action.snapshot.lastSequence;
    knownLast = lastSequence;
    // Once a refresh starts, only a snapshot covering the received high-water mark ends it.
    if (snapshot !== null || recoveryThrough !== null) {
      recoveryThrough = maxReceived !== null && lastSequence < maxReceived ? maxReceived : null;
    }
    if (snapshot === null || lastSequence >= snapshot.lastSequence) {
      snapshot = action.snapshot;
      for (const { kill } of live.values()) {
        if (kill.sequence <= lastSequence) live.delete(kill.id);
      }
    }
    for (const sequence of received) {
      if (sequence <= lastSequence) received.delete(sequence);
    }
    for (const [id, sequence] of omitted) {
      if (sequence <= lastSequence) omitted.delete(id);
    }
  } else {
    const { killmails, names, tickers } = action.frame;
    const snapshotLast = snapshot?.lastSequence ?? -1;
    const recordSequence = (sequence: number) => {
      maxReceived = Math.max(maxReceived ?? 0, sequence);
      if (knownLast === null || sequence > knownLast) received.add(sequence);
    };
    for (const kill of killmails) {
      recordSequence(kill.sequence);
      if (kill.sequence <= snapshotLast) continue;
      const previous = live.get(kill.id);
      if (previous === undefined || previous.kill.sequence < kill.sequence) {
        live.set(kill.id, { kill, names, tickers });
      }
      if ((omitted.get(kill.id) ?? Infinity) <= kill.sequence) omitted.delete(kill.id);
    }
    for (const { id, sequence } of action.frame.omitted ?? []) {
      recordSequence(sequence);
      if (sequence <= snapshotLast) continue;
      if (sequence > (live.get(id)?.kill.sequence ?? -1)) {
        omitted.set(id, Math.max(sequence, omitted.get(id) ?? -1));
      }
    }
  }
  if (knownLast !== null && (action.type === "observed" || state.snapshot === null)) {
    while (received.delete(knownLast + 1)) knownLast += 1;
  }
  const liveOverflow = trimBuffer(live);
  const omittedOverflow = trimBuffer(omitted);
  const receivedOverflow = trimBuffer(received);
  if (recoveryThrough !== null || liveOverflow || omittedOverflow || receivedOverflow) {
    recoveryThrough = maxReceived;
  }
  return { snapshot, live, received, omitted, knownLast, maxReceived, recoveryThrough };
}

function trimBuffer<Key>(buffer: Map<Key, unknown> | Set<Key>): boolean {
  if (buffer.size <= MAX_BUFFERED) return false;
  for (const key of buffer.keys()) {
    buffer.delete(key);
    if (buffer.size === MAX_BUFFERED) break;
  }
  return true;
}

export function needsKillmailSnapshot(state: KillmailStreamState): boolean {
  return (
    state.knownLast === null ||
    state.omitted.size > 0 ||
    state.recoveryThrough !== null ||
    state.received.size > 0
  );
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
