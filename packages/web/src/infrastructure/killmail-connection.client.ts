import { AUTH_ME_PATH } from "@yomawari/shared/auth";
import { z } from "zod";
import { decodeKillmailObserved, hasPublicationOrder } from "./killmail-observed.client";
import {
  emptyKillmailStream,
  hasStreamBaseline,
  itemCursor,
  snapshotCursor,
  mergedLatestKillmails,
  needsKillmailSnapshot,
  reduceKillmailStream,
} from "./killmail-stream.client";
import {
  streamSessionKey,
  type KillReportSession,
  type KillReportUpdate,
} from "../application/activity-api.port";
import type { IntelHullTarget } from "../application/intel-hull-evidence.usecase";
import { createLiveSystemKillsReader } from "./system-kills.client";
import { createRecentKillsReader, streamSnapshotSchema } from "./recent-kills.client";
import {
  LocalStandingClient,
  NEUTRAL_STANDING,
  type ViewerStanding,
  type OnVerifiedKillmailSession,
} from "./local-standing.client";
import { intelHullFromSnapshot } from "./intel-hull-snapshot.client";

const LATEST_PATH = "/killmails/v1/latest.json";
const REORDER_MS = 5_000;
const SNAPSHOT_RETRY_MS = [30_000, 60_000] as const;
const RECONNECT_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000] as const;
const MAX_RECONNECT_MS = 60_000;
const TIMEOUT_MS = 10_000;
/** Without a kill for this long, the file tells whether the feed itself still works. */
const QUIET_MS = 3 * 60_000;
const MAX_UNRECOVERED_OMISSIONS = 2048;

const sessionSchema = z.object({
  session: z
    .object({
      characterId: z.number().int().positive(),
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      scopes: z.array(z.string()),
    })
    .nullable(),
  eventStream: z
    .object({
      url: z.url({ protocol: /^wss?$/ }),
      expiresAt: z.iso.datetime(),
    })
    .nullish(),
});

type Status =
  "connecting" | "syncing" | "live" | "unavailable" | "disconnected" | "unauthenticated";
type Unrecovered = {
  readonly through: number | null;
  /** Most recent retained omissions. The cursor also covers omissions dropped from this list. */
  readonly omittedIds: readonly number[];
};

export interface KillmailConnectionUpdate {
  readonly status: Status;
  readonly offset: number;
  readonly checkedAt: number | null;
  readonly latest: ReturnType<typeof mergedLatestKillmails>;
  readonly knownLast: number | null;
  /** Present after snapshot attempts are exhausted. A null cursor means no baseline was read. */
  readonly unrecovered: Unrecovered | null;
  /** Candidates for this update only. The caller checks standing and clock-corrected age. */
  readonly liveKillIds: readonly number[];
  readonly estimateIntelHull?: NonNullable<KillReportUpdate["estimateIntelHull"]>;
}

type Socket = Pick<WebSocket, "onopen" | "onmessage" | "onclose" | "onerror" | "close">;
type Dependencies = {
  readonly fetch?: typeof fetch;
  readonly takeInitialStream?:
    (() => { response: Response; startedAt: number } | undefined) | undefined;
  readonly expectedSession?: KillReportSession;
  readonly openSocket?: (url: string) => Socket;
  readonly watchVerifiedSession?: () => OnVerifiedKillmailSession;
};

class SessionExpired extends Error {}

function expiredAtResponse(expiresAt: string, response: Response): boolean {
  const date = response.headers.get("Date");
  return date !== null && Date.parse(expiresAt) <= Date.parse(date);
}

/** Starts one subscription. Call the returned function on disposal or logout. */
export function connectKillmails(
  onUpdate: (update: KillmailConnectionUpdate) => void,
  {
    fetch: fetchFn = (...args) => fetch(...args),
    expectedSession,
    takeInitialStream,
    watchVerifiedSession,
    openSocket = (url) => new WebSocket(url),
  }: Dependencies = {},
): () => void {
  let state = emptyKillmailStream;
  let unrecovered: Unrecovered | null = null;
  let session: z.output<typeof sessionSchema>["session"] = null;
  let offset: number | null = null;
  let snapshotClock: { readonly utc: number; readonly receivedAt: number } | null = null;
  let checkedAt: number | null = null;
  /** New kills to alert on once shown. An oversize frame names them only by id until the reread. */
  const awaitingAlert = new Set<number>();
  let reconnects = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let closeConnection: (() => void) | undefined;
  let stopped = false;

  function clearStream() {
    state = emptyKillmailStream;
    offset = null;
    snapshotClock = null;
    checkedAt = null;
    unrecovered = null;
  }

  /** The feed was working at this time of the server. */
  function confirm(time: string) {
    checkedAt = Math.max(checkedAt ?? 0, Date.parse(time));
  }

  function emit(status: Status) {
    const latest = mergedLatestKillmails(state);
    // Each candidate leaves the set here, so it is handed over once.
    const liveKillIds = (latest?.killmails ?? [])
      .map(({ id }) => id)
      .filter((id) => awaitingAlert.delete(id));
    const clock = snapshotClock;
    onUpdate({
      status,
      offset: offset ?? 0,
      checkedAt,
      latest,
      knownLast: state.knownLast,
      unrecovered,
      liveKillIds,
      ...(status === "live" &&
        latest !== null &&
        unrecovered === null &&
        clock !== null && {
          estimateIntelHull: (target: IntelHullTarget, now: number) =>
            intelHullFromSnapshot(latest, target, clock.utc + (now - clock.receivedAt)),
        }),
    });
  }

  async function request(path: string, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    const response = await fetchFn(path, { signal, cache: "no-store" });
    signal.throwIfAborted();
    if (response.status === 401) throw new SessionExpired();
    return response;
  }

  async function readSession(
    signal: AbortSignal,
    initial?: { response: Response; startedAt: number },
  ) {
    const startedAt = initial?.startedAt ?? Date.now();
    const response = initial?.response ?? (await request(AUTH_ME_PATH, signal));
    if (!response.ok) throw new Error("Session request failed");
    const result = sessionSchema.parse(await response.json());
    signal.throwIfAborted();
    if (result.session === null || expiredAtResponse(result.session.expiresAt, response)) {
      throw new SessionExpired();
    }
    if (
      expectedSession !== undefined &&
      (expectedSession.characterId !== result.session.characterId ||
        expectedSession.createdAt !== result.session.createdAt)
    ) {
      throw new SessionExpired();
    }
    const changed =
      session !== null &&
      (session.characterId !== result.session.characterId ||
        session.createdAt !== result.session.createdAt);
    session = result.session;
    if (changed) clearStream();
    const ticket = result.eventStream;
    const { characterId, scopes, expiresAt } = result.session;
    const expiry = Date.parse(expiresAt);
    const serverDate = Date.parse(response.headers.get("Date") ?? "");
    const localExpiry = Number.isFinite(serverDate)
      ? Math.min(expiry, startedAt + expiry - serverDate)
      : expiry;
    return {
      changed,
      proof: {
        characterId,
        createdAt: result.session.createdAt,
        key: streamSessionKey({ ...result.session, scopes }),
        expiresAt: localExpiry,
      },
      ticket: ticket != null && !expiredAtResponse(ticket.expiresAt, response) ? ticket : null,
    };
  }

  function connect(): void {
    const onVerifiedSession = watchVerifiedSession?.();
    const connection = new AbortController();
    const { signal } = connection;
    let socket: Socket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    /** The opening read is done: only what arrives from then on is new. */
    let started = false;
    let opened = false;
    let renewedSnapshotCookie = false;
    let openProofKey: string | undefined;
    let releaseProof: (() => void) | undefined;

    function close() {
      connection.abort();
      releaseProof?.();
      releaseProof = undefined;
      clearTimeout(timer);
      clearTimeout(quietTimer);
      if (socket === undefined) return;
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
    }

    function disconnected(error?: unknown) {
      if (signal.aborted) return;
      close();
      // The next connection reads what was missed as history.
      awaitingAlert.clear();
      if (error instanceof SessionExpired) {
        session = null;
        clearStream();
        emit("unauthenticated");
        return;
      }
      const delay = RECONNECT_MS[reconnects] ?? MAX_RECONNECT_MS;
      reconnects = Math.min(reconnects + 1, RECONNECT_MS.length);
      reconnectTimer = setTimeout(connect, delay);
      emit("disconnected");
    }

    function ready() {
      reconnects = 0;
      settled = true;
      started = true;
      emit(hasStreamBaseline(state) ? "live" : "unavailable");
      awaitingAlert.clear();
      watchQuiet();
    }

    function watchQuiet() {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => void checkQuiet(), QUIET_MS);
    }

    /** No kill came for a while: asks the file whether the feed still works. */
    async function checkQuiet(): Promise<void> {
      watchQuiet();
      try {
        const response = await request(
          LATEST_PATH,
          AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        );
        if (!response.ok) return;
        const latest = streamSnapshotSchema.parse(await response.json());
        // Not while a recovery is reading the file itself.
        if (signal.aborted || !settled || needsKillmailSnapshot(state)) return;
        confirm(latest.coverage.updatedAt ?? latest.generatedAt);
        // Kills that never arrived. The usual wait leaves their frames, and alerts, time to come.
        if (snapshotCursor(latest) > (state.knownLast ?? 0)) scheduleRecovery(true);
        emit(hasStreamBaseline(state) ? "live" : "unavailable");
      } catch (error) {
        // Tried again after the next quiet interval; until then the reports only grow older.
        if (error instanceof SessionExpired) disconnected(error);
      }
    }

    function settleUnrecovered() {
      const through = state.maxReceived;
      const omittedIds = new Set(unrecovered?.omittedIds);
      for (const id of state.omitted.keys()) {
        omittedIds.delete(id);
        omittedIds.add(id);
      }
      unrecovered = {
        through: through ?? unrecovered?.through ?? null,
        omittedIds: [...omittedIds].slice(-MAX_UNRECOVERED_OMISSIONS),
      };
      // Advance past this gap while retaining received kills for display and late merges.
      state = {
        ...state,
        knownLast:
          state.publicationOrder && !hasStreamBaseline(state)
            ? null
            : through === null
              ? state.knownLast
              : Math.max(state.knownLast ?? 0, through),
        received: new Set(),
        omitted: new Map(),
        recoveryThrough: null,
      };
      ready();
    }

    async function sync(attempt: number, opening = false): Promise<void> {
      settled = false;
      emit("syncing");
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
      try {
        let response = await request(LATEST_PATH, requestSignal);
        // A missing object may also return 403. Renew only once until a file is available.
        if (response.status === 403 && !renewedSnapshotCookie) {
          const { changed, proof } = await readSession(requestSignal);
          if (proof.key !== openProofKey) {
            releaseProof?.();
            releaseProof = undefined;
          }
          if (changed) {
            disconnected();
            return;
          }
          renewedSnapshotCookie = true;
          response = await request(LATEST_PATH, requestSignal);
        }
        if (!response.ok) throw new Error("Snapshot request failed");
        renewedSnapshotCookie = false;
        const latest = streamSnapshotSchema.parse(await response.json());
        requestSignal.throwIfAborted();
        const next = reduceKillmailStream(state, { type: "snapshot", snapshot: latest });
        if (next === state) throw new Error("Snapshot precedes the active stream baseline");
        const httpDate = Date.parse(response.headers.get("Date") ?? "");
        const receivedAt = Date.now();
        // A cache may keep the origin Date even though the response has aged. Only the
        // estimate clock accounts for this, never the normal feed's display-clock correction.
        const age = response.headers.get("Age");
        const ageMs = age === null ? 0 : /^\d+$/.test(age) ? Number(age) * 1000 : NaN;
        const estimatedUtc = httpDate + ageMs;
        snapshotClock =
          Number.isSafeInteger(ageMs) && Number.isFinite(new Date(estimatedUtc).getTime())
            ? { utc: estimatedUtc, receivedAt }
            : null;
        const serverDate = Number.isFinite(httpDate) ? httpDate : Date.parse(latest.generatedAt);
        const measured = receivedAt - serverDate;
        if (Number.isFinite(measured) && (offset === null || Math.abs(measured - offset) > 5_000)) {
          offset = measured;
        }
        if (
          next.publicationOrder !== state.publicationOrder ||
          (unrecovered !== null && snapshotCursor(latest) >= (unrecovered.through ?? 0))
        ) {
          unrecovered = null;
        }
        state = next;
        confirm(latest.coverage.updatedAt ?? latest.generatedAt);
        if (!needsKillmailSnapshot(state)) {
          ready();
          return;
        }
        if (opening && state.recoveryThrough === null) {
          // Frames buffered before the first baseline get the normal reorder window.
          settled = true;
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
      timer = setTimeout(() => {
        timer = undefined;
        void sync(attempt + 1);
      }, delay);
      emit("syncing");
    }

    function scheduleRecovery(emptyBaseline = false) {
      timer ??= setTimeout(() => {
        timer = undefined;
        if (emptyBaseline || needsKillmailSnapshot(state)) void sync(0);
      }, REORDER_MS);
    }

    function observe(data: unknown) {
      if (signal.aborted || !opened) return;
      const frame = decodeKillmailObserved(data);
      if (frame === null) return;
      confirm(frame.at);
      watchQuiet();
      const previous = state;
      const modern = hasPublicationOrder(frame);
      if (previous.publicationOrder && !modern) return;
      if (!previous.publicationOrder && modern) unrecovered = null;
      const previouslyOmitted = unrecovered?.omittedIds ?? [];
      // Omission replays at an abandoned cursor must not reopen the same recovery.
      const through = unrecovered?.through ?? -1;
      const omitted = frame.omitted?.filter((entry) => itemCursor(entry) > through);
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
      if (started && !frame.replay && hasStreamBaseline(state)) {
        const knownIds = new Set(previous.snapshot?.killmails.map(({ id }) => id));
        for (const kill of [...frame.killmails, ...(omitted ?? [])]) {
          if (
            itemCursor(kill) > (previous.knownLast ?? -1) &&
            !previous.received.has(itemCursor(kill)) &&
            !previous.live.has(kill.id) &&
            !previouslyOmitted.includes(kill.id) &&
            !knownIds.has(kill.id)
          ) {
            awaitingAlert.add(kill.id);
          }
        }
      }
      const needsSnapshot = needsKillmailSnapshot(state);
      if (!settled) return;
      if (!hasStreamBaseline(previous) && unrecovered !== null) {
        if ((state.maxReceived ?? -1) > (previous.maxReceived ?? -1)) {
          scheduleRecovery(true);
          emit("syncing");
        }
        return;
      }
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
      if (needsKillmailSnapshot(previous) || !hasStreamBaseline(previous)) {
        ready();
        return;
      }
      emit("live");
    }

    async function open() {
      const { changed, proof, ticket } = await readSession(
        AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        reconnects === 0 ? takeInitialStream?.() : undefined,
      );
      if (changed && !signal.aborted) emit("connecting");
      if (signal.aborted) return;
      if (ticket === null) {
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
        // Every server opens the socket only after matching the cookie, ticket and session.
        if (proof.expiresAt > Date.now()) {
          openProofKey = proof.key;
          releaseProof = onVerifiedSession?.(proof);
        }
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

/** Adapts file and stream data to the same standing-aware reports used by the map and Feed. */
export function subscribeKillReports(
  fetchFn: typeof fetch,
  session: KillReportSession,
  receive: (update: KillReportUpdate) => void,
  sharedStanding?: LocalStandingClient,
  takeInitialStream?: Dependencies["takeInitialStream"],
): () => void {
  const standings = sharedStanding ?? new LocalStandingClient(fetchFn);
  if (sharedStanding === undefined) standings.setSession(session.characterId, session.createdAt);
  let current: KillmailConnectionUpdate | undefined;
  let projection:
    | {
        readonly latest: NonNullable<KillmailConnectionUpdate["latest"]>;
        readonly standing: ViewerStanding;
        readonly read: ReturnType<typeof createRecentKillsReader>;
      }
    | undefined;

  let systemReader = createLiveSystemKillsReader(fetchFn, session);
  let wasHealthy = false;

  function getViewer(now = Date.now()): ViewerStanding {
    return standings.read(session.characterId, now) ?? NEUTRAL_STANDING;
  }

  function publish(update: KillmailConnectionUpdate, liveKillIds: readonly number[]) {
    const { status, latest, offset, unrecovered } = update;
    const read: KillReportUpdate["read"] =
      latest === null
        ? null
        : (minutes, now) => {
            const standing = getViewer(now);
            if (projection?.latest !== latest || projection.standing !== standing)
              projection = { latest, standing, read: createRecentKillsReader(latest, standing) };
            return projection.read(minutes, now - offset);
          };
    if (latest === null) projection = undefined;
    const healthy =
      status === "live" &&
      latest !== null &&
      unrecovered === null &&
      latest.coverage.caughtUp &&
      latest.coverage.gaps.length === 0 &&
      (latest.coverage.blockedUntil === undefined ||
        latest.coverage.blockedUntil === null ||
        Date.parse(latest.coverage.blockedUntil) + offset <= Date.now());
    if (!healthy && wasHealthy) systemReader = createLiveSystemKillsReader(fetchFn, session);
    wasHealthy = healthy;
    const systemKillsAt = healthy
      ? (() => {
          const reader = systemReader;
          let lastViewer: ViewerStanding | undefined;
          let source: KillReportUpdate["systemKills"];
          return (now: number) => {
            const standing = getViewer(now);
            if (source === undefined || standing !== lastViewer) {
              lastViewer = standing;
              source = reader(latest, getViewer);
            }
            return source;
          };
        })()
      : undefined;
    receive({
      status,
      offset,
      checkedAt: update.checkedAt,
      incomplete:
        unrecovered !== null ||
        (latest !== null && (!latest.coverage.caughtUp || latest.coverage.gaps.length > 0)),
      blockedUntil: latest?.coverage.blockedUntil ?? null,
      liveKillIds: getViewer().personalized ? liveKillIds : [],
      read,
      contactsLoading: () => standings.loading(),
      ...(systemKillsAt === undefined
        ? {}
        : { systemKills: systemKillsAt(Date.now()), systemKillsAt }),
      ...(update.estimateIntelHull === undefined
        ? {}
        : { estimateIntelHull: update.estimateIntelHull }),
    });
  }

  function republish() {
    // Standing changes reclassify display data; they do not replay earlier alert candidates.
    if (current !== undefined) publish(current, []);
  }

  const unsubscribeStanding = standings.subscribe(republish);
  const stop = connectKillmails(
    (update) => {
      current = update;
      publish(update, update.liveKillIds);
    },
    {
      fetch: fetchFn,
      expectedSession: session,
      takeInitialStream,
      watchVerifiedSession: () => standings.watchSocket(),
    },
  );

  return () => {
    unsubscribeStanding();
    stop();
  };
}
