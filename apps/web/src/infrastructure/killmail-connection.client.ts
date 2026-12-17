import { AUTH_ME_PATH } from "@yomawari/shared/auth";
import { z } from "zod";
import { decodeKillmailObserved } from "./killmail-observed.client";
import {
  emptyKillmailStream,
  mergedLatestKillmails,
  needsKillmailSnapshot,
  reduceKillmailStream,
} from "./killmail-stream.client";
import { streamSnapshotSchema } from "./recent-kills.client";

const LATEST_PATH = "/killmails/v1/latest.json";
const REORDER_MS = 5_000;
const SNAPSHOT_RETRY_MS = [30_000, 60_000] as const;
const RECONNECT_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000] as const;
const TIMEOUT_MS = 10_000;

const sessionSchema = z.object({
  session: z.object({ expiresAt: z.iso.datetime() }).nullable(),
  eventStream: z
    .object({ url: z.url({ protocol: /^wss?$/ }), expiresAt: z.iso.datetime() })
    .nullish(),
});

type Status =
  "connecting" | "syncing" | "live" | "unavailable" | "disconnected" | "unauthenticated";
type Unrecovered = {
  readonly through: number | null;
  readonly omittedIds: readonly number[];
};

export interface KillmailConnectionUpdate {
  readonly status: Status;
  readonly latest: ReturnType<typeof mergedLatestKillmails>;
  readonly knownLast: number | null;
  /** Present after snapshot attempts are exhausted. A null cursor means no baseline was read. */
  readonly unrecovered: Unrecovered | null;
  /** Candidates for this update only. Standing and the alert time window belong to the caller. */
  readonly liveKillIds: readonly number[];
}

type Socket = Pick<WebSocket, "onopen" | "onmessage" | "onclose" | "onerror" | "close">;
type Dependencies = {
  readonly fetch?: typeof fetch;
  readonly openSocket?: (url: string) => Socket;
};

class SessionExpired extends Error {}

/** Starts one subscription. Call the returned function on disposal or logout. */
export function connectKillmails(
  onUpdate: (update: KillmailConnectionUpdate) => void,
  {
    fetch: fetchFn = (...args) => fetch(...args),
    openSocket = (url) => new WebSocket(url),
  }: Dependencies = {},
): () => void {
  let state = emptyKillmailStream;
  let unrecovered: Unrecovered | null = null;
  let reconnects = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let closeConnection: (() => void) | undefined;
  let stopped = false;

  function emit(status: Status, liveKillIds: readonly number[] = []) {
    onUpdate({
      status,
      latest: mergedLatestKillmails(state),
      knownLast: state.knownLast,
      unrecovered,
      liveKillIds,
    });
  }

  async function request(path: string, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    const response = await fetchFn(path, { signal, cache: "no-store" });
    signal.throwIfAborted();
    if (response.status === 401) throw new SessionExpired();
    return response;
  }

  async function readSession(signal: AbortSignal) {
    const response = await request(AUTH_ME_PATH, signal);
    if (!response.ok) throw new Error("Session request failed");
    const result = sessionSchema.parse(await response.json());
    signal.throwIfAborted();
    if (result.session === null || Date.parse(result.session.expiresAt) <= Date.now()) {
      throw new SessionExpired();
    }
    return result.eventStream;
  }

  async function readLatest(signal: AbortSignal) {
    let response = await request(LATEST_PATH, signal);
    if (response.status === 403) {
      await readSession(signal);
      response = await request(LATEST_PATH, signal);
    }
    if (!response.ok) throw new Error("Snapshot request failed");
    const latest = streamSnapshotSchema.parse(await response.json());
    signal.throwIfAborted();
    return latest;
  }

  function connect(): void {
    const connection = new AbortController();
    const { signal } = connection;
    let socket: Socket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let readySince: number | null = null;
    let opened = false;

    function close() {
      connection.abort();
      clearTimeout(timer);
      if (socket === undefined) return;
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
    }

    function disconnected(error?: unknown) {
      if (signal.aborted) return;
      close();
      if (error instanceof SessionExpired) {
        emit("unauthenticated");
        return;
      }
      const delay = RECONNECT_MS[reconnects++];
      if (delay !== undefined) reconnectTimer = setTimeout(connect, delay);
      emit("disconnected");
    }

    function ready() {
      reconnects = 0;
      readySince = Date.now();
      emit(state.snapshot === null ? "unavailable" : "live");
    }

    function settleUnrecovered() {
      const through = state.maxReceived;
      unrecovered = {
        through: through ?? unrecovered?.through ?? null,
        omittedIds: [...new Set([...(unrecovered?.omittedIds ?? []), ...state.omitted.keys()])],
      };
      // Advance past this gap while retaining received kills for display and late merges.
      state = {
        ...state,
        knownLast: through === null ? state.knownLast : Math.max(state.knownLast ?? 0, through),
        received: new Set(),
        omitted: new Map(),
        recoveryThrough: null,
      };
      ready();
    }

    async function sync(attempt: number, opening = false): Promise<void> {
      readySince = null;
      emit("syncing");
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
      try {
        const latest = await readLatest(requestSignal);
        if (signal.aborted) return;
        state = reduceKillmailStream(state, { type: "snapshot", snapshot: latest });
        if (unrecovered !== null && latest.lastSequence >= (unrecovered.through ?? 0)) {
          unrecovered = null;
        }
        if (!needsKillmailSnapshot(state)) {
          ready();
          return;
        }
        if (opening && state.recoveryThrough === null) {
          // Frames buffered before the first baseline get the normal reorder window.
          readySince = Date.now();
          scheduleRecovery();
          emit("syncing");
          return;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof SessionExpired) {
          disconnected(error);
          return;
        }
      }
      const delay = SNAPSHOT_RETRY_MS[attempt];
      if (delay === undefined) {
        settleUnrecovered();
        return;
      }
      timer = setTimeout(() => void sync(attempt + 1), delay);
      emit("syncing");
    }

    function scheduleRecovery() {
      timer ??= setTimeout(() => {
        timer = undefined;
        if (needsKillmailSnapshot(state)) void sync(0);
      }, REORDER_MS);
    }

    function observe(data: unknown) {
      if (signal.aborted || !opened) return;
      const frame = decodeKillmailObserved(data);
      if (frame === null) return;
      const previous = state;
      const previouslyOmitted = unrecovered?.omittedIds ?? [];
      // Omission replays at an abandoned cursor must not reopen the same recovery.
      const through = unrecovered?.through ?? -1;
      const omitted = frame.omitted?.filter(({ sequence }) => sequence > through);
      state = reduceKillmailStream(previous, {
        type: "observed",
        frame: omitted === undefined ? frame : { ...frame, omitted },
      });
      if (unrecovered?.omittedIds.length) {
        unrecovered = {
          ...unrecovered,
          omittedIds: unrecovered.omittedIds.filter((id) => !state.live.has(id)),
        };
      }
      const needsSnapshot = needsKillmailSnapshot(state);
      if (readySince === null) return;
      if (needsSnapshot) {
        if (
          previous.maxReceived !== null &&
          state.knownLast !== null &&
          state.knownLast >= previous.maxReceived &&
          previous.recoveryThrough === null &&
          [...previous.omitted.keys()].every((id) => !state.omitted.has(id))
        ) {
          // A batch can fill the old gap and introduce a new one at the same time.
          clearTimeout(timer);
          timer = undefined;
        }
        scheduleRecovery();
        emit("syncing");
        return;
      }
      clearTimeout(timer);
      timer = undefined;
      if (needsKillmailSnapshot(previous) || previous.snapshot === null) {
        ready();
        return;
      }
      const liveKillIds = new Set<number>();
      const baseline = Math.max(previous.knownLast ?? -1, previous.maxReceived ?? -1);
      const knownIds = new Set(previous.snapshot.killmails.map(({ id }) => id));
      for (const kill of frame.killmails) {
        if (
          kill.sequence > baseline &&
          Date.parse(kill.occurredAt) > readySince &&
          !previous.live.has(kill.id) &&
          !previouslyOmitted.includes(kill.id) &&
          !knownIds.has(kill.id)
        ) {
          liveKillIds.add(kill.id);
        }
      }
      emit("live", [...liveKillIds]);
    }

    async function open() {
      const ticket = await readSession(AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]));
      if (signal.aborted) return;
      if (ticket == null || Date.parse(ticket.expiresAt) <= Date.now()) {
        throw new Error("No usable connection ticket");
      }
      socket = openSocket(ticket.url);
      socket.onclose = () => {
        disconnected();
      };
      socket.onerror = () => {
        disconnected();
      };
      socket.onmessage = ({ data }) => {
        observe(data);
      };
      socket.onopen = () => {
        if (signal.aborted || opened) return;
        opened = true;
        clearTimeout(timer);
        timer = undefined;
        void sync(0, true);
      };
      timer = setTimeout(disconnected, TIMEOUT_MS);
    }

    if (stopped) return;
    closeConnection = close;
    emit("connecting");
    void open().catch(disconnected);
  }

  connect();
  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    closeConnection?.();
  };
}
