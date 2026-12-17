import { AUTH_ME_PATH } from "@yomawari/shared/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectKillmails, type KillmailConnectionUpdate } from "./killmail-connection.client";

const AT = "2026-12-17T00:00:00.000Z";
const EXPIRES = "2026-12-17T02:00:00.000Z";
const LATEST = "/killmails/v1/latest.json";
const pilot = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function kill(sequence: number, id = sequence, occurredAt = new Date().toISOString()) {
  return {
    id,
    sequence,
    occurredAt,
    publishedAt: occurredAt,
    totalValue: 0,
    systemId: 30000001,
    victim: pilot,
    attackers: [],
  };
}

function snapshot(lastSequence: number, killmails = [kill(lastSequence)]) {
  return Response.json({
    v: 1,
    generatedAt: AT,
    coverage: { since: AT, collectingSince: AT, caughtUp: true, gaps: [] },
    names: {},
    tickers: {},
    lastSequence,
    killmails,
  });
}

function frame(killmails: ReturnType<typeof kill>[], omitted: ReturnType<typeof kill>[] = []) {
  return JSON.stringify({
    v: 1,
    type: "killmail.observed",
    id: "test-frame",
    at: AT,
    names: {},
    tickers: {},
    killmails,
    omitted,
  });
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
class FakeSocket {
  onopen: WebSocket["onopen"] | null = null;
  onclose: WebSocket["onclose"] | null = null;
  onerror: WebSocket["onerror"] | null = null;
  onmessage: WebSocket["onmessage"] | null = null;
  close = vi.fn();

  event(type: "open" | "close" | "error" | "message", data?: string) {
    const event = type === "message" ? new MessageEvent(type, { data }) : new Event(type);
    Reflect.apply(this[`on${type}`] ?? (() => undefined), this, [event]);
  }
}

function setup() {
  const updates: KillmailConnectionUpdate[] = [];
  const sockets: FakeSocket[] = [];
  let ticket = 0;
  const readLatest = vi.fn<() => Promise<Response>>(() => Promise.resolve(snapshot(10)));
  const readSession = vi.fn<() => Promise<Response>>(() =>
    Promise.resolve(
      Response.json({
        session: { expiresAt: EXPIRES },
        eventStream: { url: `ws://localhost/?ticket=${String(++ticket)}`, expiresAt: EXPIRES },
      }),
    ),
  );
  const fetchFn = vi.fn<typeof fetch>((path) => {
    if (path === AUTH_ME_PATH) return readSession();
    if (path === LATEST) return readLatest();
    throw new Error("Unexpected path");
  });
  const openSocket = vi.fn<(url: string) => FakeSocket>(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  });
  const stop = connectKillmails((update) => updates.push(update), { fetch: fetchFn, openSocket });
  const update = () => updates.at(-1);
  const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const connect = async () => {
    await advance();
    const socket = sockets.at(-1);
    if (!socket) throw new Error("No socket");
    socket.event("open");
    await advance();
    return socket;
  };
  return {
    updates,
    sockets,
    update,
    stop,
    fetchFn,
    openSocket,
    readLatest,
    readSession,
    advance,
    connect,
  };
}

beforeEach(() => vi.useFakeTimers({ now: Date.parse(AT) }));
afterEach(() => vi.useRealTimers());

describe("connectKillmails", () => {
  it("opens before fetching, merges in-flight frames, and only reports fresh live IDs once", async () => {
    const h = setup();
    const pending = deferredResponse();
    h.readLatest.mockReturnValueOnce(pending.promise);
    await h.advance();
    expect(h.readLatest).not.toHaveBeenCalled();
    const socket = await h.connect();
    socket.event("message", frame([kill(11)]));
    pending.resolve(snapshot(10));
    await h.advance();
    expect(h.update()).toMatchObject({ status: "live", knownLast: 11, liveKillIds: [] });
    expect(h.update()?.latest?.killmails.map(({ id }) => id)).toEqual([11, 10]);
    await h.advance(1);
    socket.event("message", frame([kill(12)]));
    expect(h.update()?.liveKillIds).toEqual([12]);
    socket.event("message", frame([kill(12), kill(13, 12), kill(14, 14, AT)]));
    expect(h.update()).toMatchObject({ knownLast: 14, liveKillIds: [] });
    socket.event("message", "invalid");
    await h.advance(180_000);
    expect(h.fetchFn).toHaveBeenCalledTimes(2);
    expect(h.fetchFn.mock.calls[1]?.[0]).toBe(LATEST);
    expect(h.fetchFn.mock.calls[1]?.[1]?.cache).toBe("no-store");
    h.stop();
  });

  it("gives out-of-order delivery five seconds and skips recovery when the gap fills", async () => {
    const h = setup();
    const socket = await h.connect();
    await h.advance(1);
    socket.event("message", frame([kill(12)]));
    await h.advance(4_999);
    expect(h.readLatest).toHaveBeenCalledTimes(1);
    socket.event("message", frame([kill(11)]));
    expect(h.update()).toMatchObject({ status: "live", knownLast: 12, liveKillIds: [] });
    await h.advance(60_000);
    expect(h.readLatest).toHaveBeenCalledTimes(1);
    h.stop();
  });

  it("runs one recovery flight and retries stale snapshots after 30 and 60 seconds", async () => {
    const h = setup();
    const socket = await h.connect();
    const pending = deferredResponse();
    h.readLatest
      .mockReturnValueOnce(pending.promise)
      .mockImplementationOnce(() => Promise.resolve(snapshot(13)))
      .mockImplementationOnce(() => Promise.resolve(snapshot(15, [kill(15), kill(14)])));
    socket.event("message", frame([kill(13)], [kill(12)]));
    await h.advance(5_000);
    expect(h.readLatest).toHaveBeenCalledTimes(2);
    socket.event("message", frame([kill(15)]));
    await h.advance(5_000);
    expect(h.readLatest).toHaveBeenCalledTimes(2);
    pending.resolve(snapshot(11));
    await h.advance();
    expect(h.update()).toMatchObject({ status: "syncing", knownLast: 11 });
    await h.advance(29_999);
    expect(h.readLatest).toHaveBeenCalledTimes(2);
    await h.advance(1);
    expect(h.update()).toMatchObject({ status: "syncing", knownLast: 13 });
    await h.advance(59_999);
    expect(h.readLatest).toHaveBeenCalledTimes(3);
    await h.advance(1);
    expect(h.update()).toMatchObject({
      status: "live",
      knownLast: 15,
      unrecovered: null,
      liveKillIds: [],
    });
    await h.advance(90_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);
    h.stop();
  });

  it("gives a new gap its own window when a batch also fills the previous gap", async () => {
    const h = setup();
    const socket = await h.connect();
    socket.event("message", frame([kill(12)]));
    await h.advance(4_999);
    socket.event("message", frame([kill(11), kill(14)]));
    await h.advance(4_999);
    expect(h.readLatest).toHaveBeenCalledTimes(1);
    await h.advance(1);
    expect(h.readLatest).toHaveBeenCalledTimes(2);
    h.stop();
  });

  it("advances after exhaustion, exposes omissions, and ignores replays at the abandoned gap", async () => {
    const h = setup();
    const socket = await h.connect();
    socket.event("message", frame([kill(13)], [kill(12)]));
    await h.advance(95_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);
    expect(h.update()).toMatchObject({
      status: "live",
      knownLast: 13,
      unrecovered: { through: 13, omittedIds: [12] },
    });
    socket.event("message", frame([], [kill(12)]));
    await h.advance(95_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);
    socket.event("message", frame([kill(12)]));
    expect(h.update()).toMatchObject({
      knownLast: 13,
      unrecovered: { through: 13, omittedIds: [] },
      liveKillIds: [],
    });
    socket.event("message", frame([kill(14)]));
    expect(h.update()).toMatchObject({ knownLast: 14, liveKillIds: [14] });
    h.stop();
  });

  it("gets a new ticket after disconnect and discards old frames and aborted snapshots", async () => {
    const h = setup();
    const old = deferredResponse();
    const current = deferredResponse();
    h.readLatest.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const first = await h.connect();
    const lateFrame = first.onmessage;
    first.event("close");
    expect(h.fetchFn.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    await h.advance(999);
    expect(h.openSocket).toHaveBeenCalledTimes(1);
    await h.advance(1);
    expect(h.openSocket.mock.calls.map(([url]) => url)).toEqual([
      "ws://localhost/?ticket=1",
      "ws://localhost/?ticket=2",
    ]);
    const second = await h.connect();
    second.event("message", frame([kill(21)]));
    Reflect.apply(lateFrame ?? (() => undefined), first, [
      new MessageEvent("message", { data: frame([kill(99)]) }),
    ]);
    current.resolve(snapshot(20));
    await h.advance();
    const update = h.update();
    old.resolve(snapshot(100));
    await h.advance();
    expect(h.update()).toBe(update);
    expect(update).toMatchObject({ status: "live", knownLast: 21, liveKillIds: [] });
    h.stop();
  });

  it("reports an unavailable baseline after failed bootstrap without alerting on later frames", async () => {
    const h = setup();
    h.readLatest.mockImplementation(() => Promise.resolve(new Response(null, { status: 404 })));
    const first = await h.connect();
    first.event("message", frame([kill(11)]));
    await h.advance(90_000);
    expect(h.readLatest).toHaveBeenCalledTimes(3);
    expect(h.update()).toMatchObject({
      latest: null,
      status: "unavailable",
      knownLast: 11,
      unrecovered: { through: 11 },
    });
    first.event("message", frame([kill(12)]));
    expect(h.update()).toMatchObject({ status: "unavailable", knownLast: 12, liveKillIds: [] });
    h.readLatest.mockImplementationOnce(() => Promise.resolve(snapshot(12)));
    first.event("close");
    await h.advance(1_000);
    await h.connect();
    expect(h.update()).toMatchObject({
      status: "live",
      knownLast: 12,
      unrecovered: null,
      liveKillIds: [],
    });
    h.stop();
  });

  it("times out a socket that never opens and waits for a new ticket before trying again", async () => {
    const h = setup();
    await h.advance(10_000);
    expect(h.sockets[0]?.close).toHaveBeenCalledOnce();
    expect(h.readLatest).not.toHaveBeenCalled();
    expect(h.openSocket).toHaveBeenCalledOnce();
    await h.advance(1_000);
    expect(h.readSession).toHaveBeenCalledTimes(2);
    expect(h.openSocket).toHaveBeenCalledTimes(2);
    h.stop();
  });

  it("renews the file cookie on a 403 and stops on a snapshot 401", async () => {
    const h = setup();
    h.readLatest
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const socket = await h.connect();
    expect(h.fetchFn.mock.calls.map(([path]) => path)).toEqual([
      AUTH_ME_PATH,
      LATEST,
      AUTH_ME_PATH,
      LATEST,
    ]);
    expect(socket.close).toHaveBeenCalledOnce();
    await h.advance(180_000);
    expect(h.update()?.status).toBe("unauthenticated");
    expect(h.openSocket).toHaveBeenCalledOnce();
    h.stop();
  });

  it("stops reconnecting when the session expires, or when reconnect attempts are exhausted", async () => {
    const expired = setup();
    const socket = await expired.connect();
    expired.readSession.mockResolvedValueOnce(Response.json({ session: null }));
    socket.event("error");
    await expired.advance(180_000);
    expect(expired.update()?.status).toBe("unauthenticated");
    expect(expired.readSession).toHaveBeenCalledTimes(2);
    expired.stop();

    const failing = setup();
    failing.readSession.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 503 })),
    );
    await failing.advance(600_000);
    expect(failing.readSession).toHaveBeenCalledTimes(8);
    expect(failing.update()?.status).toBe("disconnected");
    failing.stop();
  });

  it("ignores an in-flight ticket and cancels reconnect on stop", async () => {
    const h = setup();
    const ticket = deferredResponse();
    h.readSession.mockReturnValueOnce(ticket.promise);
    h.stop();
    ticket.resolve(Response.json({ session: null }));
    await h.advance(180_000);
    expect(h.updates).toHaveLength(1);
    expect(h.openSocket).not.toHaveBeenCalled();

    const reconnecting = setup();
    const socket = await reconnecting.connect();
    socket.event("close");
    reconnecting.stop();
    await reconnecting.advance(180_000);
    expect(reconnecting.readSession).toHaveBeenCalledTimes(1);
  });
});
