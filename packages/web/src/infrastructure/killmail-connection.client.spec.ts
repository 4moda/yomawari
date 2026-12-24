import { AUTH_ME_PATH } from "@yomawari/shared/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { KillReportUpdate } from "../application/activity-api.port";
import {
  connectKillmails,
  subscribeKillReports,
  type KillmailConnectionUpdate,
} from "./killmail-connection.client";

import { STANDING_MAX_AGE_MS } from "./local-standing.client";
import type { streamSnapshotSchema } from "./recent-kills.client";

type SnapshotKill = z.output<typeof streamSnapshotSchema>["killmails"][number];

const AT = "2026-12-17T00:00:00.000Z";
const EXPIRES = "2026-12-17T02:00:00.000Z";
const SESSION = { characterId: 90000001, createdAt: AT, expiresAt: EXPIRES, scopes: ["contacts"] };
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

function snapshot(
  lastSequence: number,
  killmails: readonly SnapshotKill[] = [kill(lastSequence)],
  lastCursor?: number,
) {
  return Response.json({
    v: 1,
    generatedAt: AT,
    coverage: { since: AT, collectingSince: AT, caughtUp: true, gaps: [] },
    names: {},
    tickers: {},
    lastSequence,
    ...(lastCursor === undefined ? {} : { lastCursor }),
    killmails,
  });
}

function sessionResponse(ticket = 1, session = SESSION, date?: string, expiresAt = EXPIRES) {
  return Response.json(
    { session, eventStream: { url: `ws://localhost/?ticket=${String(ticket)}`, expiresAt } },
    date === undefined ? undefined : { headers: { Date: date } },
  );
}

type EventFixture = SnapshotKill & { readonly cursor?: number };

function frame(killmails: EventFixture[], omitted: EventFixture[] = [], replay = false) {
  return JSON.stringify({
    v: 1,
    type: "killmail.observed",
    id: "test-frame",
    at: AT,
    names: {},
    tickers: {},
    killmails,
    omitted,
    ...(replay ? { replay } : {}),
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

function setup(watchVerifiedSession?: () => (proof: { key: string }) => () => void) {
  const updates: KillmailConnectionUpdate[] = [];
  const sockets: FakeSocket[] = [];
  let ticket = 0;
  const readLatest = vi.fn<() => Promise<Response>>(() => Promise.resolve(snapshot(10)));
  const readSession = vi.fn<() => Promise<Response>>(() =>
    Promise.resolve(sessionResponse(++ticket)),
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
  const stop = connectKillmails((update) => updates.push(update), {
    fetch: fetchFn,
    openSocket,
    ...(watchVerifiedSession === undefined ? {} : { watchVerifiedSession }),
  });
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
  it("offers a proof only for an open socket even if its snapshot is missing, and releases it on loss", async () => {
    const release = vi.fn();
    const attach = vi.fn(() => release);
    const { advance, readSession, readLatest, sockets, stop } = setup(() => attach);
    readLatest.mockResolvedValue(new Response(null, { status: 503 }));
    await advance();
    sockets[0]?.event("close");
    await advance(1000);
    expect(attach).not.toHaveBeenCalled(); // A current response/ticket alone proves nothing.
    sockets[1]?.event("open");
    await advance();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(readSession).toHaveBeenCalledTimes(2);
    await advance(360_000);
    expect(release).not.toHaveBeenCalled(); // A missing baseline does not end the connection.
    expect(readSession).toHaveBeenCalledTimes(2);
    sockets[1]?.event("error");
    expect(release).toHaveBeenCalledTimes(1);
    stop();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("offers historical hull evidence only while live with a separately dated snapshot", async () => {
    const unverified = setup();
    await unverified.connect();
    expect(unverified.update()?.status).toBe("live");
    expect(unverified.update()?.estimateIntelHull).toBeUndefined();
    unverified.stop();

    const verified = setup();
    const response = snapshot(10);
    response.headers.set("Date", new Date(AT).toUTCString());
    verified.readLatest.mockResolvedValueOnce(response);
    const socket = await verified.connect();
    expect(verified.update()?.status).toBe("live");
    expect(verified.update()?.estimateIntelHull).toBeTypeOf("function");
    socket.event("close");
    expect(verified.update()?.status).toBe("disconnected");
    expect(verified.update()?.estimateIntelHull).toBeUndefined();
    verified.stop();
  });

  it("accounts for cached response Age in historical evidence without changing normal display time", async () => {
    const now = Date.parse(AT);
    const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    const target = {
      systemId: 30000001,
      characterId: SESSION.characterId,
      sightedAt: now - 1000,
      reportedHull: { shipTypeId: null, shipGroupId: null, shipName: null },
    };
    const publications = [5, 10, 15, 20, 25, 65].map((minutes, i) => ({
      ...kill(i + 1, i + 1, ago(minutes)),
      attackers: [{ ...pilot, characterId: SESSION.characterId, shipTypeId: 22456 }],
    }));
    // Use the same otherwise usable snapshot. Date alone would make even the cached copy
    // appear within the freshness budget at receipt.
    for (const age of [undefined, "0", "121", "-1", "1.5", "bogus", "999999999999999999999"]) {
      const h = setup();
      const headers = {
        Date: new Date(AT).toUTCString(),
        ...(age === undefined ? {} : { Age: age }),
      };
      h.readLatest.mockResolvedValueOnce(
        Response.json(
          {
            v: 1,
            generatedAt: AT,
            lastSequence: publications.length,
            names: { "22456": "Sabre" },
            tickers: {},
            killmails: publications,
            coverage: {
              since: ago(70),
              collectingSince: ago(70),
              updatedAt: AT,
              caughtUp: true,
              gaps: [],
            },
          },
          { headers },
        ),
      );
      await h.connect();
      const update = h.update();
      expect(update).toMatchObject({ status: "live", offset: 0 });
      if (age === undefined || age === "0") {
        expect(update?.estimateIntelHull?.(target, now)).toMatchObject({ shipName: "Sabre" });
      } else if (age === "121") {
        expect(update?.estimateIntelHull?.(target, now)).toBeNull();
      } else {
        expect(update?.estimateIntelHull).toBeUndefined();
      }
      h.stop();
    }
  });

  it("adopts publication order without letting a legacy response discard a buffered reset frame", async () => {
    const h = setup();
    h.readLatest.mockResolvedValueOnce(snapshot(10_000, [kill(10_000, 1)]));
    const socket = await h.connect();
    h.readLatest.mockResolvedValueOnce(snapshot(10_001, [kill(10_001, 99)]));
    socket.event(
      "message",
      frame([{ ...kill(101, 2, new Date(Date.parse(AT) + 1000).toISOString()), cursor: 10_001 }]),
    );
    expect(h.update()).toMatchObject({ status: "syncing", knownLast: null, liveKillIds: [] });
    await h.advance(5_000);
    expect(h.update()?.latest?.killmails.map(({ id }) => id)).toEqual([1]);
    h.readLatest.mockResolvedValueOnce(snapshot(10_000, [kill(10_000, 1)], 10_000));
    await h.advance(30_000);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 10_001, liveKillIds: [] });
    expect(
      h
        .update()
        ?.latest?.killmails.map(({ id }) => id)
        .sort((a, b) => a - b),
    ).toEqual([1, 2]);
    socket.event("message", frame([{ ...kill(102, 3), cursor: 10_002 }]));
    expect(h.update()).toMatchObject({ knownLast: 10_002, liveKillIds: [3] });
    h.stop();
  });

  it("keeps trying after a failed upgrade snapshot without alerting off the old baseline", async () => {
    const h = setup();
    h.readLatest.mockResolvedValue(snapshot(10_000, [kill(10_000, 1)]));
    const socket = await h.connect();
    socket.event("message", frame([{ ...kill(101, 2), cursor: 10_001 }]));
    await h.advance(95_000); // 5s reordering plus the two bounded snapshot retries
    expect(h.update()).toMatchObject({ status: "unavailable", liveKillIds: [] });
    expect(h.update()?.latest?.killmails.map(({ id }) => id)).toEqual([1]);
    h.readLatest.mockResolvedValueOnce(snapshot(10_000, [kill(10_000, 1)], 10_001));
    socket.event("message", frame([{ ...kill(102, 3), cursor: 10_002 }]));
    await h.advance(5_000);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 10_002, liveKillIds: [] });
    expect(h.update()?.latest?.killmails.map(({ id }) => id)).toContain(3);
    h.stop();
  });

  it("uses committed order for omissions and keeps history and reconnect silent", async () => {
    const h = setup();
    const first = { ...kill(10_000, 1), cursor: 10_000 };
    h.readLatest.mockResolvedValueOnce(snapshot(10_000, [first], 10_000));
    const socket = await h.connect();
    const historic = { ...kill(99, 2), cursor: 10_001 };
    socket.event("message", frame([historic], [], true));
    expect(h.update()).toMatchObject({ knownLast: 10_001, liveKillIds: [] });
    const live = { ...kill(101, 3), cursor: 10_002 };
    socket.event("message", frame([live]));
    expect(h.update()?.liveKillIds).toEqual([3]);
    socket.event("message", frame([live]));
    expect(h.update()?.liveKillIds).toEqual([]);

    const omitted = { ...kill(102, 4), cursor: 10_003 };
    h.readLatest.mockResolvedValueOnce(snapshot(15_000, [kill(15_000, 99)], 9_999));
    socket.event("message", frame([], [omitted]));
    await h.advance(5_000);
    expect(h.update()?.latest?.killmails.map(({ id }) => id)).toEqual([3, 2, 1]);
    h.readLatest.mockResolvedValueOnce(snapshot(10_000, [first, historic, live, omitted], 10_003));
    await h.advance(30_000);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 10_003, liveKillIds: [4] });
    socket.event("message", frame([omitted], [omitted]));
    expect(h.update()?.liveKillIds).toEqual([]);

    socket.event("close");
    const through = { ...kill(103, 5), cursor: 10_004 };
    h.readLatest.mockResolvedValueOnce(snapshot(10_000, [first, omitted, through], 10_004));
    await h.advance(1_000);
    const reconnected = await h.connect();
    expect(reconnected).not.toBe(socket);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 10_004, liveKillIds: [] });
    reconnected.event("message", frame([{ ...kill(104, 6), cursor: 10_005 }]));
    expect(h.update()).toMatchObject({ knownLast: 10_005, liveKillIds: [6] });
    h.stop();
  });

  it("opens before fetching, merges in-flight frames, and only reports new live IDs once", async () => {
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
    expect(h.update()).toMatchObject({ knownLast: 14, liveKillIds: [14] });
    socket.event("message", "invalid");
    await h.advance(170_000);
    expect(h.fetchFn).toHaveBeenCalledTimes(2);
    expect(h.fetchFn.mock.calls[1]?.[0]).toBe(LATEST);
    expect(h.fetchFn.mock.calls[1]?.[1]?.cache).toBe("no-store");
    h.stop();
  });

  it("asks the file whether a quiet feed still works, and fetches kills that never arrived", async () => {
    const at = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString();
    const checked = async (minutes: number, last: number) => {
      const file = (await snapshot(last).json()) as { coverage: object };
      return Response.json({ ...file, coverage: { ...file.coverage, updatedAt: at(minutes) } });
    };
    const h = setup();
    const socket = await h.connect();
    expect(h.update()?.checkedAt).toBe(Date.parse(AT));

    // No new kill, but the feed works.
    h.readLatest.mockResolvedValueOnce(await checked(2, 10));
    await h.advance(180_000);
    expect(h.update()).toMatchObject({ status: "live", checkedAt: Date.parse(at(2)) });
    // A failed read confirms nothing.
    h.readLatest.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await h.advance(180_000);
    expect(h.update()?.checkedAt).toBe(Date.parse(at(2)));
    expect(h.readLatest).toHaveBeenCalledTimes(3);

    // The file is written before its frame arrives: that kill still alerts.
    h.readLatest.mockResolvedValueOnce(await checked(9, 11));
    await h.advance(180_000);
    socket.event("message", frame([kill(11)]));
    expect(h.update()).toMatchObject({ knownLast: 11, liveKillIds: [11] });
    await h.advance(10_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);

    // A frame that never comes: the kill is read from the file.
    h.readLatest.mockImplementation(() => checked(12, 12));
    await h.advance(175_000);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 12, liveKillIds: [] });
    h.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([undefined, new Date(AT).toUTCString()])(
    "accepts valid sessions, tickets and live candidates with a fast device clock (Date: %s)",
    async (date) => {
      vi.setSystemTime(new Date("2026-12-18T00:00:00.000Z"));
      const h = setup();
      // Recheck on a 403 using a response with the given server Date.
      h.readLatest.mockResolvedValueOnce(new Response(null, { status: 403 }));
      h.readSession.mockResolvedValueOnce(sessionResponse(2, SESSION, date));
      const socket = await h.connect();
      socket.event("message", frame([kill(11, 11, AT)]));
      expect(h.update()).toMatchObject({ status: "live", knownLast: 11, liveKillIds: [11] });
      h.stop();
    },
  );

  it.each([
    { expiresAt: EXPIRES, status: "unauthenticated" },
    { expiresAt: AT, status: "disconnected" },
  ])("uses the response Date to reject an expired session or ticket ($status)", async (row) => {
    const h = setup();
    const socket = await h.connect();
    socket.event("close");
    const serverTime = row.expiresAt === EXPIRES ? EXPIRES : AT;
    h.readSession.mockResolvedValueOnce(
      sessionResponse(2, SESSION, new Date(serverTime).toUTCString(), row.expiresAt),
    );
    await h.advance(1_000);
    expect(h.openSocket).toHaveBeenCalledOnce();
    expect(h.update()?.status).toBe(row.status);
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
    expect(h.update()).toMatchObject({ status: "live", knownLast: 12, liveKillIds: [11] });
    await h.advance(60_000);
    expect(h.readLatest).toHaveBeenCalledTimes(1);
    h.stop();
  });

  it("alerts once on each new kill of an oversize frame, after the reread", async () => {
    const h = setup();
    const socket = await h.connect();
    const ids = Array.from({ length: 40 }, (_, index) => 11 + index);
    h.readLatest.mockImplementation(() =>
      Promise.resolve(
        snapshot(
          51,
          [10, ...ids, 51].map((id) => kill(id)),
        ),
      ),
    );
    socket.event(
      "message",
      frame(
        [],
        ids.map((id) => kill(id)),
      ),
    );
    expect(h.update()).toMatchObject({ status: "syncing", liveKillIds: [] });
    // One that arrives whole during the wait is shown, so it alerts at once.
    socket.event("message", frame([kill(51)]));
    expect(h.update()).toMatchObject({ status: "syncing", liveKillIds: [51] });
    await h.advance(5_000);
    expect(h.update()?.status).toBe("live");
    expect(h.updates.flatMap(({ liveKillIds }) => liveKillIds).sort((a, b) => a - b)).toEqual([
      ...ids,
      51,
    ]);
    h.stop();
  });

  it("stays silent on omitted kills of a replay, of the opening read, and across a reconnect", async () => {
    const h = setup();
    const pending = deferredResponse();
    h.readLatest.mockReturnValueOnce(pending.promise);
    const socket = await h.connect();
    socket.event("message", frame([], [kill(11)]));
    pending.resolve(snapshot(10));
    await h.advance();
    h.readLatest.mockResolvedValueOnce(snapshot(11, [kill(10), kill(11)]));
    await h.advance(5_000);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 11 });

    socket.event("message", frame([], [kill(12)], true));
    h.readLatest.mockResolvedValueOnce(snapshot(12, [kill(11), kill(12)]));
    await h.advance(5_000);
    expect(h.update()).toMatchObject({ status: "live", knownLast: 12 });

    socket.event("message", frame([], [kill(13)]));
    socket.event("close");
    h.readLatest.mockResolvedValueOnce(snapshot(13, [kill(12), kill(13)]));
    await h.advance(1_000);
    await h.connect();
    expect(h.update()).toMatchObject({ status: "live", knownLast: 13 });
    expect(h.updates.flatMap(({ liveKillIds }) => liveKillIds)).toEqual([]);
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

  it("bounds accumulated omissions while retaining their replay cursor until snapshot coverage", async () => {
    const h = setup();
    const socket = await h.connect();
    const first = Array.from({ length: 1100 }, (_, i) => kill(11 + i));
    const second = Array.from({ length: 1100 }, (_, i) => kill(1111 + i));
    socket.event("message", frame([], first));
    await h.advance(95_000);
    socket.event("message", frame([], second));
    await h.advance(95_000);
    const unrecovered = h.update()?.unrecovered;
    expect(unrecovered).toEqual({
      through: 2210,
      omittedIds: [...first, ...second].slice(-2048).map(({ id }) => id),
    });
    socket.event("message", frame([], first));
    socket.event("message", frame([], second));
    await h.advance(95_000);
    expect(h.readLatest).toHaveBeenCalledTimes(7);
    expect(h.update()).toMatchObject({ knownLast: 2210, unrecovered });
    h.readLatest.mockResolvedValueOnce(snapshot(2210));
    socket.event("close");
    await h.advance(1_000);
    await h.connect();
    expect(h.update()).toMatchObject({ knownLast: 2210, unrecovered: null });
    h.stop();
  });

  it("keeps the latest across disconnect until a new session for the same character is confirmed", async () => {
    const h = setup();
    const socket = await h.connect();
    socket.event("message", frame([], [kill(11)]));
    await h.advance(95_000);
    const retained = h.update();
    socket.event("close");
    expect(h.update()).toMatchObject({ ...retained, status: "disconnected" });
    h.readSession.mockResolvedValueOnce(
      sessionResponse(2, { ...SESSION, createdAt: "2026-12-17T00:01:00.000Z" }),
    );
    await h.advance(1_000);
    expect(h.update()).toMatchObject({
      status: "connecting",
      latest: null,
      knownLast: null,
      unrecovered: null,
    });
    h.readLatest.mockResolvedValueOnce(snapshot(1));
    await h.connect();
    expect(h.update()).toMatchObject({ status: "live", knownLast: 1 });
    h.stop();
  });

  it("closes the old socket before retrying a 403 snapshot for a different character", async () => {
    const h = setup();
    const socket = await h.connect();
    h.readLatest.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const nextSession = { ...SESSION, characterId: SESSION.characterId + 1 };
    h.readSession
      .mockResolvedValueOnce(sessionResponse(2, nextSession))
      .mockResolvedValueOnce(sessionResponse(3, nextSession));
    socket.event("message", frame([], [kill(11)]));
    await h.advance(5_000);
    expect(socket.close).toHaveBeenCalledOnce();
    expect(h.readLatest).toHaveBeenCalledTimes(2);
    expect(h.update()).toMatchObject({
      status: "disconnected",
      latest: null,
      knownLast: null,
      unrecovered: null,
    });
    h.readLatest.mockResolvedValueOnce(snapshot(1));
    await h.advance(1_000);
    await h.connect();
    expect(h.update()).toMatchObject({ status: "live", knownLast: 1 });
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
    first.event("message", frame([kill(11)]));
    await h.advance(5_000);
    expect(h.readLatest).toHaveBeenCalledTimes(3);
    h.readLatest.mockResolvedValueOnce(snapshot(12));
    first.event("message", frame([kill(12)]));
    first.event("message", frame([kill(12)]));
    await h.advance(5_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);
    expect(h.update()).toMatchObject({
      status: "live",
      knownLast: 12,
      unrecovered: null,
      liveKillIds: [],
    });
    first.event("message", frame([kill(13)]));
    expect(h.update()?.liveKillIds).toEqual([13]);
    h.stop();
  });

  it("retries an empty exhausted baseline only on first new progress", async () => {
    const h = setup();
    h.readLatest.mockImplementation(() => Promise.resolve(new Response(null, { status: 404 })));
    const socket = await h.connect();
    await h.advance(90_000);
    expect(h.update()).toMatchObject({ knownLast: null, status: "unavailable" });
    await h.advance(120_000);
    expect(h.readLatest).toHaveBeenCalledTimes(3);
    h.readLatest.mockResolvedValueOnce(snapshot(1));
    socket.event("message", frame([kill(1)]));
    await h.advance(5_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);
    expect(h.update()).toMatchObject({ status: "live", liveKillIds: [] });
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

  it("does not renew again on timed retries of a persistently forbidden snapshot", async () => {
    const h = setup();
    h.readLatest.mockImplementation(() => Promise.resolve(new Response(null, { status: 403 })));
    await h.connect();
    await h.advance(90_000);
    expect(h.readLatest).toHaveBeenCalledTimes(4);
    expect(h.readSession).toHaveBeenCalledTimes(2);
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

  it("stops reconnecting when the session expires", async () => {
    const expired = setup();
    const socket = await expired.connect();
    socket.event("message", frame([], [kill(11)]));
    await expired.advance(95_000);
    expect(expired.update()?.unrecovered).toEqual({ through: 11, omittedIds: [11] });
    expired.readSession.mockResolvedValueOnce(Response.json({ session: null }));
    socket.event("error");
    await expired.advance(180_000);
    expect(expired.update()).toMatchObject({
      status: "unauthenticated",
      latest: null,
      knownLast: null,
      unrecovered: null,
    });
    expect(expired.readSession).toHaveBeenCalledTimes(2);
    expired.stop();
  });

  it("keeps retrying through a long outage at a bounded rate and resumes without replay", async () => {
    const h = setup();
    try {
      const socket = await h.connect();
      socket.event("message", frame([kill(11)]));
      expect(h.update()?.liveKillIds).toEqual([11]);

      const offline = () => Promise.resolve(new Response(null, { status: 503 }));
      h.readSession.mockImplementation(offline);
      socket.event("close");
      await h.advance(600_000);
      expect(h.readSession).toHaveBeenCalledTimes(15);
      expect(h.update()?.status).toBe("disconnected");

      h.readSession.mockImplementation(() => Promise.resolve(sessionResponse(2)));
      h.readLatest.mockImplementation(() => Promise.resolve(snapshot(12, [kill(11), kill(12)])));
      await h.advance(3_000);
      const recovered = await h.connect();
      expect(recovered).not.toBe(socket);
      expect(h.update()).toMatchObject({ status: "live", knownLast: 12, liveKillIds: [] });
      recovered.event("message", frame([kill(12), kill(13)]));
      expect(h.update()?.liveKillIds).toEqual([13]);
    } finally {
      h.stop();
    }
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

describe("subscribeKillReports", () => {
  it("retries a partial standing twice, then stays neutral until a new connection, and does not poll after expiry", async () => {
    const subject = {
      ...kill(10),
      victim: { ...pilot, characterId: 90000002, corporationId: 1 },
      attackers: [{ ...pilot, characterId: 90000003, corporationId: 3 }],
    };
    let contactsStatus = 503;
    const readHistory = vi.fn(() => Promise.resolve(new Response(null, { status: 404 })));
    const contacts = vi.fn(() =>
      Promise.resolve(
        Response.json(
          {
            contactLists: [
              {
                source: "character",
                entries: [{ targetKind: "corporation", targetId: 1, standing: 10 }],
              },
            ],
          },
          { status: contactsStatus },
        ),
      ),
    );
    const profile = vi.fn(() =>
      Promise.resolve(Response.json({ corporationId: 2, allianceId: null })),
    );
    const active = {
      ...SESSION,
      expiresAt: new Date(Date.parse(AT) + 30 * STANDING_MAX_AGE_MS).toISOString(),
      scopes: ["contacts"],
    };
    const fetchFn: typeof fetch = (path) => {
      if (path === AUTH_ME_PATH)
        return Promise.resolve(
          Response.json({
            session: active,
            eventStream: {
              url: "ws://localhost/?ticket=synthetic",
              expiresAt: active.expiresAt,
            },
          }),
        );
      if (path === LATEST) return Promise.resolve(snapshot(10, [subject]));
      if (path === "/killmails/v1/systems/30000001/history.json") return readHistory();
      if (path === "/api/v1/characters/90000001") return profile();
      if (path === "/api/v1/characters/90000001/contact-lists") return contacts();
      return Promise.reject(new Error("Unexpected request"));
    };
    const sockets: FakeSocket[] = [];
    vi.stubGlobal(
      "WebSocket",
      class extends FakeSocket {
        constructor() {
          super();
          sockets.push(this);
        }
      },
    );
    const updates: KillReportUpdate[] = [];
    const update = () => updates.at(-1);
    const report = () => update()?.read?.(30, Date.now());
    const stop = subscribeKillReports(fetchFn, SESSION, (value) => updates.push(value));

    async function retry(index: number, wait = 0) {
      await vi.advanceTimersByTimeAsync(wait);
      sockets[index]?.event("open");
      await vi.advanceTimersByTimeAsync(0);
    }

    try {
      await retry(0);
      expect(report()?.personalized).toBe(false);
      await vi.advanceTimersByTimeAsync(90_000);
      contactsStatus = 200;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(report()?.personalized).toBe(false);
      expect(contacts).toHaveBeenCalledTimes(3);
      sockets[0]?.event("close");

      await retry(1, 1_000);
      expect(report()?.personalized).toBe(true);
      expect(report()?.kills[0]?.losses.friendlyCount).toBe(1);
      expect(update()?.liveKillIds).toEqual([]);
      const personalizedDock = update()?.systemKillsAt?.(Date.now());
      expect(await personalizedDock?.(30000001)).toMatchObject({
        kind: "ok",
        value: { personalized: true },
      });
      await vi.advanceTimersByTimeAsync(STANDING_MAX_AGE_MS);
      const neutralDock = update()?.systemKillsAt?.(Date.now());
      expect(neutralDock).not.toBe(personalizedDock);
      expect(await neutralDock?.(30000001)).toMatchObject({
        kind: "ok",
        value: { personalized: false },
      });
      expect(readHistory).toHaveBeenCalledOnce();
      expect(report()?.personalized).toBe(false);
      expect(contacts).toHaveBeenCalledTimes(4);
      sockets[1]?.event("close");

      await retry(2, 1_000);
      expect(report()?.personalized).toBe(true);
      expect(contacts).toHaveBeenCalledTimes(5);
      expect(profile).toHaveBeenCalledTimes(5);
      expect(update()?.liveKillIds).toEqual([]);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  it("uses the snapshot clock for live frames and cancels standing at the session boundary", async () => {
    const updates: KillReportUpdate[] = [];
    const pending = deferredResponse();
    let profileSignal: AbortSignal | null | undefined;
    const fetchFn = vi.fn<typeof fetch>((path, init) => {
      if (path === AUTH_ME_PATH) return Promise.resolve(sessionResponse());
      if (path === LATEST) return Promise.resolve(snapshot(10));
      if (path === "/api/v1/characters/90000001") {
        profileSignal = init?.signal;
        return pending.promise;
      }
      return Promise.reject(new Error("Unexpected request"));
    });
    const sockets: FakeSocket[] = [];
    vi.stubGlobal(
      "WebSocket",
      class extends FakeSocket {
        constructor() {
          super();
          sockets.push(this);
        }
      },
    );
    const stop = subscribeKillReports(fetchFn, SESSION, (update) => {
      updates.push(update);
    });

    try {
      await vi.advanceTimersByTimeAsync(3_000);
      const socket = sockets[0];
      if (socket === undefined) throw new Error("No socket");
      socket.event("open");
      await vi.advanceTimersByTimeAsync(0);
      expect(updates.at(-1)).toMatchObject({ status: "live", offset: 3_000 });
      expect(updates.at(-1)?.read?.(10, Date.now()).personalized).toBe(false);
      await vi.advanceTimersByTimeAsync(8_000);
      socket.event("message", frame([kill(11)]));
      expect(updates.at(-1)).toMatchObject({ offset: 3_000, liveKillIds: [] });
      stop();
      expect(profileSignal?.aborted).toBe(true);
      expect(socket.close).toHaveBeenCalledOnce();
      const emissions = updates.length;
      pending.resolve(Response.json({ corporationId: 1, allianceId: null }));
      await vi.advanceTimersByTimeAsync(0);
      expect(updates).toHaveLength(emissions);
      expect(fetchFn).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("shares dock history with the existing socket: zero healthy-idle or event HTTP; reloads after reconnect", async () => {
  let latestSequence = 10;
  const fetchFn = vi.fn<typeof fetch>((path) => {
    if (path === AUTH_ME_PATH) return Promise.resolve(sessionResponse());
    if (path === LATEST) return Promise.resolve(snapshot(latestSequence));
    if (
      (typeof path === "string" ? path : path instanceof URL ? path.href : path.url).endsWith(
        "history.json",
      )
    )
      return Promise.resolve(new Response(null, { status: 404 }));
    if (
      (typeof path === "string" ? path : path instanceof URL ? path.href : path.url).endsWith(
        "contact-lists",
      )
    )
      return Promise.resolve(Response.json({ contactLists: [] }));
    return Promise.resolve(Response.json({ corporationId: 2, allianceId: null }));
  });
  const sockets: FakeSocket[] = [];
  vi.stubGlobal("WebSocket", function () {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  });
  const updates: KillReportUpdate[] = [];
  const stop = subscribeKillReports(fetchFn, SESSION, (value) => updates.push(value));
  const update = () => updates.at(-1);
  try {
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]?.event("open");
    await vi.advanceTimersByTimeAsync(0);
    await update()?.systemKills?.(30000001);
    expect(fetchFn).toHaveBeenCalledTimes(5); // session, latest, profile, contacts, selected history
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(fetchFn).toHaveBeenCalledTimes(5);
    sockets[0]?.event("message", frame([{ ...kill(11), systemId: 30000002 }]));
    await update()?.systemKills?.(30000001);
    sockets[0]?.event("message", frame([kill(12)]));
    expect(await update()?.systemKills?.(30000001)).toMatchObject({
      kind: "ok",
      value: { kills: [{ killmailId: 12 }, { killmailId: 10 }] },
    });
    expect(fetchFn).toHaveBeenCalledTimes(5);
    expect(sockets).toHaveLength(1);
    latestSequence = 12;
    sockets[0]?.event("close");
    expect(update()?.systemKills).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]?.event("open");
    await vi.advanceTimersByTimeAsync(0);
    await update()?.systemKills?.(30000001);
    expect(
      fetchFn.mock.calls.filter(([path]) =>
        (typeof path === "string" ? path : path instanceof URL ? path.href : path.url).endsWith(
          "history.json",
        ),
      ),
    ).toHaveLength(2);
    expect(update()?.liveKillIds).toEqual([]);
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});
