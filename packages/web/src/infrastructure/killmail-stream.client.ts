import type { z } from "zod";
import { newerPublishedKill } from "../application/system-kill-assembly.usecase";
import { hasPublicationOrder, type KillmailObservedFrame } from "./killmail-observed.client";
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
  readonly publicationOrder: boolean;
  readonly live: ReadonlyMap<number, LiveKill>;
  readonly received: ReadonlySet<number>;
  readonly omitted: ReadonlyMap<number, number>;
  readonly knownLast: number | null;
  readonly maxReceived: number | null;
  readonly recoveryThrough: number | null;
}

export const emptyKillmailStream: KillmailStreamState = {
  snapshot: null,
  publicationOrder: false,
  live: new Map(),
  received: new Set(),
  omitted: new Map(),
  knownLast: null,
  maxReceived: null,
  recoveryThrough: null,
};

export const itemCursor = (item: {
  readonly sequence: number;
  readonly cursor?: number | undefined;
}) => item.cursor ?? item.sequence;

export const snapshotCursor = (snapshot: Latest) => snapshot.lastCursor ?? snapshot.lastSequence;

export function hasStreamBaseline(state: KillmailStreamState): boolean {
  return (
    state.snapshot !== null && (state.snapshot.lastCursor !== undefined) === state.publicationOrder
  );
}

type StreamAction =
  | { readonly type: "snapshot"; readonly snapshot: Latest }
  | { readonly type: "observed"; readonly frame: KillmailObservedFrame };

export function reduceKillmailStream(
  state: KillmailStreamState,
  action: StreamAction,
): KillmailStreamState {
  const publicationOrder =
    action.type === "snapshot"
      ? action.snapshot.lastCursor !== undefined
      : hasPublicationOrder(action.frame);
  // Once a producer advertises publication order, legacy frames/snapshots cannot
  // rebase it. A modern frame can arrive before the first modern snapshot.
  if (state.publicationOrder && !publicationOrder) return state;
  if (publicationOrder && !state.publicationOrder) {
    state = { ...emptyKillmailStream, snapshot: state.snapshot, publicationOrder };
  }
  const currentBaseline =
    state.snapshot !== null && (state.snapshot.lastCursor !== undefined) === publicationOrder
      ? state.snapshot
      : null;
  if (
    publicationOrder &&
    action.type === "snapshot" &&
    currentBaseline !== null &&
    snapshotCursor(action.snapshot) < snapshotCursor(currentBaseline)
  ) {
    return state;
  }
  const live = new Map(state.live);
  const received = new Set(state.received);
  const omitted = new Map(state.omitted);
  let snapshot = state.snapshot;
  let knownLast = state.knownLast;
  let maxReceived = state.maxReceived;
  let recoveryThrough = state.recoveryThrough;

  if (action.type === "snapshot") {
    const lastSequence = snapshotCursor(action.snapshot);
    knownLast = lastSequence;
    // Once a refresh starts, only a snapshot covering the received high-water mark ends it.
    if (currentBaseline !== null || recoveryThrough !== null) {
      recoveryThrough = maxReceived !== null && lastSequence < maxReceived ? maxReceived : null;
    }
    if (currentBaseline === null || lastSequence >= snapshotCursor(currentBaseline)) {
      snapshot = action.snapshot;
      for (const { kill } of live.values()) {
        if (itemCursor(kill) <= lastSequence) live.delete(kill.id);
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
    const snapshotLast = currentBaseline === null ? -1 : snapshotCursor(currentBaseline);
    const recordSequence = (sequence: number) => {
      maxReceived = Math.max(maxReceived ?? 0, sequence);
      if (knownLast === null || sequence > knownLast) received.add(sequence);
    };
    for (const kill of killmails) {
      const sequence = itemCursor(kill);
      recordSequence(sequence);
      if (sequence <= snapshotLast) continue;
      const previous = live.get(kill.id);
      if (previous === undefined || itemCursor(previous.kill) < sequence) {
        live.set(kill.id, { kill, names, tickers });
      }
      if ((omitted.get(kill.id) ?? Infinity) <= sequence) omitted.delete(kill.id);
    }
    for (const entry of action.frame.omitted ?? []) {
      const { id } = entry;
      const sequence = itemCursor(entry);
      const item = live.get(id);
      recordSequence(sequence);
      if (sequence <= snapshotLast) continue;
      if (sequence > (item === undefined ? -1 : itemCursor(item.kill))) {
        omitted.set(id, Math.max(sequence, omitted.get(id) ?? -1));
      }
    }
  }
  if (knownLast !== null && (action.type === "observed" || currentBaseline === null)) {
    while (received.delete(knownLast + 1)) knownLast += 1;
  }
  const liveOverflow = trimBuffer(live);
  const omittedOverflow = trimBuffer(omitted);
  const receivedOverflow = trimBuffer(received);
  if (recoveryThrough !== null || liveOverflow || omittedOverflow || receivedOverflow) {
    recoveryThrough = maxReceived;
  }
  return {
    snapshot,
    publicationOrder,
    live,
    received,
    omitted,
    knownLast,
    maxReceived,
    recoveryThrough,
  };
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
  if (state.publicationOrder && snapshot.lastCursor === undefined) return snapshot;
  const kills = new Map<number, Kill>();
  const names = { ...snapshot.names };
  const tickers = { ...snapshot.tickers };
  for (const kill of snapshot.killmails) {
    const previous = kills.get(kill.id);
    if (previous === undefined || newerPublishedKill(kill, previous)) kills.set(kill.id, kill);
  }
  const live = [...state.live.values()].sort((a, b) => itemCursor(a.kill) - itemCursor(b.kill));
  for (const entry of live) {
    const previous = kills.get(entry.kill.id);
    if (previous !== undefined && !newerPublishedKill(entry.kill, previous)) continue;
    kills.set(entry.kill.id, entry.kill);
    Object.assign(names, entry.names);
    Object.assign(tickers, entry.tickers);
  }
  const killmails = [...kills.values()].sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.id - a.id,
  );
  return { ...snapshot, names, tickers, killmails };
}
