import { gunzipSync, gzipSync } from "node:zlib";
import { GetItemCommand, PutItemCommand, type AttributeValue } from "@aws-sdk/client-dynamodb";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { PublishCommand } from "@aws-sdk/client-sns";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createFeedLambdaHandler } from "./aws-feed-entry";

const start = Date.parse("2026-01-01T00:00:00Z");
const prefix = "feed/yomawari/dev/";
const env = {
  YOMAWARI_PHASE: "dev",
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_FEED_INTERVAL_MINUTES: "5",
};
const arn = "arn:aws:lambda:ap-northeast-1:123456789012:function:eve-yomawari-dev-feed:live";

// A Blob's stream would need real time, which fake timers do not give.
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function fixture() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  const objects = new Map<
    string,
    { bytes: Uint8Array; metadata: Record<string, string>; etag: string }
  >();
  let version = 0;
  let failSns = false;
  let failLatest = false;
  let failHistoryProgress = false;
  let failRead: Error | null = null;
  let ships: string | null = JSON.stringify({
    formatVersion: 1,
    sde: { buildNumber: 1, releaseDate: "2026-01-01" },
    ships: [{ id: 587, groupId: 9999, names: { en: "Rifter" } }],
  });
  const writes: string[] = [];
  const dynamo = {
    send: vi.fn(async (command: GetItemCommand | PutItemCommand) => {
      await Promise.resolve();
      const input = command.input;
      expect(input.TableName).toBe("eve-yomawari-dev-feed-state");
      if (command instanceof GetItemCommand)
        return { $metadata: {}, Item: rows.get(command.input.Key?.["pk"]?.S ?? "") };
      const item = command.input.Item;
      const key = item?.["pk"]?.S;
      if (!item || !key) throw new Error("Missing synthetic row");
      if (failHistoryProgress && item["body"]?.S?.includes('"historyWritten":1'))
        throw new Error("Synthetic progress failure");
      rows.set(key, structuredClone(item));
      return { $metadata: {} };
    }),
  };
  const s3 = {
    send: vi.fn(
      async (
        command: GetObjectCommand | HeadObjectCommand | PutObjectCommand,
      ): Promise<
        HeadObjectCommandOutput & { Body?: { transformToWebStream(): ReadableStream<Uint8Array> } }
      > => {
        await Promise.resolve();
        const key = command.input.Key ?? "";
        expect(command.input.ExpectedBucketOwner).toBe("123456789012");
        if (key === "yomawari/dev/data/ships.json") {
          if (ships === null) throw new Error("Synthetic ship list failure");
          const bytes = new TextEncoder().encode(ships);
          return { $metadata: {}, Body: { transformToWebStream: () => streamOf(bytes) } };
        }
        expect(key.startsWith(prefix)).toBe(true);
        if (failRead !== null) {
          const error = failRead;
          failRead = null;
          throw error;
        }
        const old = objects.get(key);
        if (command instanceof PutObjectCommand) {
          if (failLatest && key.endsWith("files/killmails/v1/latest.json"))
            throw new Error("Synthetic latest failure");
          if (old && command.input.IfNoneMatch === "*")
            throw Object.assign(new Error("exists"), { name: "PreconditionFailed" });
          if (!(command.input.Body instanceof Uint8Array))
            throw new Error("Missing synthetic bytes");
          objects.set(key, {
            bytes: command.input.Body,
            metadata: command.input.Metadata ?? {},
            etag: String(++version),
          });
          writes.push(key);
          return { $metadata: {} };
        }
        if (!old) throw Object.assign(new Error("missing"), { name: "NotFound" });
        return {
          $metadata: {},
          ContentLength: old.bytes.byteLength,
          Metadata: old.metadata,
          ETag: old.etag,
          ...(command instanceof GetObjectCommand
            ? {
                Body: {
                  transformToWebStream: () => streamOf(old.bytes),
                },
              }
            : {}),
        };
      },
    ),
  };
  const sns = {
    send: vi.fn(async (command: PublishCommand) => {
      await Promise.resolve();
      expect(command.input.TopicArn).toBe(
        "arn:aws:sns:ap-northeast-1:123456789012:eve-yomawari-dev-feed",
      );
      if (failSns) throw new Error("Synthetic SNS failure");
      return { $metadata: {}, MessageId: "synthetic-message" };
    }),
  };
  const clients = vi.fn(() => ({ dynamo, s3, sns }));
  const handler = createFeedLambdaHandler(env, clients);
  const run = () => {
    const began = Date.now();
    const result = handler(
      { schedulerExecutionId: "run-1" },
      { invokedFunctionArn: arn, getRemainingTimeInMillis: () => 55_000 - (Date.now() - began) },
    );
    return result;
  };
  return {
    run,
    handler,
    clients,
    rows,
    objects,
    s3,
    sns,
    writes,
    failNextFeedObject: (error: Error) => {
      failRead = error;
    },
    dropShips: () => {
      ships = null;
    },
    failSns: (value: boolean) => {
      failSns = value;
    },
    failLatest: (value: boolean) => {
      failLatest = value;
    },
    failHistoryProgress: (value: boolean) => {
      failHistoryProgress = value;
    },
    checkpoint: () =>
      JSON.parse(rows.get("FEED#CHECKPOINT")?.["body"]?.S ?? "null") as {
        generation: string | null;
        pending: { id: string } | null;
      } | null,
  };
}

/** Kill 42 is the newest; `olderSystemId` adds kill 41 to the backfill. */
function upstream(olderSystemId?: number, victim: object = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    await Promise.resolve();
    if (inputUrl(url).endsWith("sequence.json")) return Response.json({ sequence: 100 });
    const older = olderSystemId !== undefined && inputUrl(url).endsWith("/99.json");
    if (older || inputUrl(url).endsWith("/100.json"))
      return Response.json({
        killmail_id: older ? 41 : 42,
        uploaded_at: start / 1000,
        esi: {
          solar_system_id: older ? olderSystemId : 30000142,
          killmail_time: new Date(start).toISOString(),
          victim,
          attackers: [],
        },
        zkb: { totalValue: 100 },
      });
    if (inputUrl(url).startsWith("https://r2z2.zkillboard.com/"))
      return new Response(null, { status: 404 });
    throw new Error("Unexpected synthetic fetch");
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function drain<T>(promise: Promise<T>): Promise<T> {
  // Attach the observer before advancing fake timers so rejected invocations are not unhandled.
  const observed = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  const outcome = await observed;
  if ("error" in outcome) throw outcome.error;
  return outcome.value;
}

beforeEach(() => vi.useFakeTimers({ now: start }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("real scheduled Feed Lambda with synthetic services", () => {
  it("logs the Scheduler run and the ID of the notification it sent", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    upstream();
    const f = fixture();
    await drain(f.run());
    const sent = JSON.parse(f.sns.send.mock.calls[0]?.[0].input.Message ?? "{}") as { id: string };
    expect(sent.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "feed_collection",
        schedulerExecutionId: "run-1",
        notificationIds: [sent.id],
      }),
    );
    info.mockRestore();
  });

  it("rejects cross-Phase or unqualified invocation before initializing clients", async () => {
    const f = fixture();
    for (const invokedFunctionArn of [
      arn.replace("-dev-", "-prd-"),
      arn.replace(":live", ""),
      arn.replace(":live", ":1"),
    ]) {
      await expect(
        f.handler({}, { invokedFunctionArn, getRemainingTimeInMillis: () => 55_000 }),
      ).rejects.toThrow("live alias");
    }
    expect(f.clients).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "0", "-1", "1.5", "five"])(
    "rejects the interval %j before initializing clients",
    async (interval) => {
      const clients = vi.fn();
      const handler = createFeedLambdaHandler(
        { ...env, YOMAWARI_FEED_INTERVAL_MINUTES: interval },
        clients,
      );
      await expect(
        handler({}, { invokedFunctionArn: arn, getRemainingTimeInMillis: () => 55_000 }),
      ).rejects.toThrow("Invalid Feed configuration.");
      expect(clients).not.toHaveBeenCalled();
    },
  );

  it("stops a long invocation before its omitted kills overflow the notification", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: unknown) => {
        const sequence = Number(/\/(\d+)\.json$/.exec(inputUrl(url))?.[1]);
        return Promise.resolve(
          inputUrl(url).endsWith("sequence.json")
            ? Response.json({ sequence: 100_000_000 })
            : Response.json({
                killmail_id: sequence,
                uploaded_at: start / 1000,
                esi: {
                  solar_system_id: 30000142,
                  killmail_time: new Date(start).toISOString(),
                  victim: {},
                  attackers: [],
                },
                zkb: { totalValue: 100 },
              }),
        );
      }),
    );
    const f = fixture();
    const began = Date.now();
    const result = f.handler(
      {},
      { invokedFunctionArn: arn, getRemainingTimeInMillis: () => 240_000 - (Date.now() - began) },
    );
    await vi.advanceTimersByTimeAsync(240_000);
    await expect(result).resolves.toEqual({ status: "collected", steps: 201 });
  });

  it("collects real reader output, commits one snapshot per invocation and never writes a Web path", async () => {
    const fetch = upstream();
    const f = fixture();
    expect(await drain(f.run())).toMatchObject({ status: "collected" });
    expect(fetch.mock.calls.some(([url]) => inputUrl(url).endsWith("/100.json"))).toBe(true);
    expect(f.writes.filter((key) => key.endsWith("/checkpoint"))).toHaveLength(1);
    const bytes = f.objects.get(prefix + "files/killmails/v1/latest.json")?.bytes;
    expect(bytes).toBeDefined();
    const latest = JSON.parse(gunzipSync(required(bytes)).toString()) as {
      killmails: { id: number }[];
    };
    expect(latest.killmails.map((kill) => kill.id)).toEqual([42]);
    expect(f.sns.send).toHaveBeenCalledTimes(1);
    expect(f.checkpoint()?.pending).toBeNull();
  });

  it.each([
    ["the published ship list", 9999],
    ["the bundled one when it cannot be read", 25],
  ])("takes ship groups from %s", async (_name, groupId) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    upstream(undefined, { ship_type_id: 587 });
    const f = fixture();
    if (groupId === 25) f.dropShips();
    await drain(f.run());
    const bytes = f.objects.get(prefix + "files/killmails/v1/latest.json")?.bytes;
    expect(JSON.parse(gunzipSync(required(bytes)).toString())).toMatchObject({
      killmails: [{ victim: { shipTypeId: 587, shipGroupId: groupId } }],
    });
    const fallbacks = warn.mock.calls.filter(([line]) => {
      const message: unknown = line;
      return (
        typeof message === "object" &&
        message !== null &&
        "event" in message &&
        message.event === "static_data_fallback" &&
        "file" in message &&
        message.file === "ships.json"
      );
    });
    expect(fallbacks).toHaveLength(groupId === 25 ? 1 : 0);
    warn.mockRestore();
  });

  it("retries the pinned identical SNS envelope before any next upstream read", async () => {
    const fetch = upstream();
    const f = fixture();
    f.failSns(true);
    await expect(drain(f.run())).rejects.toThrow("Synthetic SNS failure");
    const pending = f.checkpoint()?.pending?.id;
    expect(pending).toBeTruthy();
    const body = f.sns.send.mock.calls[0]?.[0].input.Message;
    f.failSns(false);
    fetch.mockClear();
    await f.handler({}, { invokedFunctionArn: arn, getRemainingTimeInMillis: () => 29_000 });
    expect(fetch).not.toHaveBeenCalled();
    expect(f.sns.send.mock.calls[1]?.[0].input.Message).toBe(body);
    expect(f.checkpoint()).toMatchObject({ generation: pending, pending: null });
  });

  it("does not notify or advance the generation when latest publication fails", async () => {
    upstream();
    const f = fixture();
    f.failLatest(true);
    await expect(drain(f.run())).rejects.toThrow("latest failure");
    expect(f.sns.send).not.toHaveBeenCalled();
    expect(f.checkpoint()?.generation).toBeNull();
    expect(f.checkpoint()?.pending).toBeTruthy();
  });

  it("does not fabricate an empty latest file before the first actual killmail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: unknown) =>
        Promise.resolve(
          inputUrl(url).endsWith("sequence.json")
            ? Response.json({ sequence: 100 })
            : new Response(null, { status: 404 }),
        ),
      ),
    );
    const f = fixture();
    expect(await drain(f.run())).toMatchObject({ status: "unavailable" });
    expect(f.objects.has(prefix + "files/killmails/v1/latest.json")).toBe(false);
    expect(f.sns.send).not.toHaveBeenCalled();
  });

  it("extends a saved block across invocations and logs the limit, deferral, and recovery", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const minute = 60_000;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { error: "temporarily_blocked", message: "Too many 404s (synthetic private text)" },
          { status: 429, headers: { "Retry-After": "360" } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const f = fixture();
    try {
      await expect(drain(f.run())).rejects.toThrow("blocked");
      expect(warn).toHaveBeenCalledWith({
        event: "feed_rate_limited",
        request: "sequence",
        httpStatus: 429,
        reason: "excessive_404s",
        retryAfterMs: 6 * minute,
        consecutiveRateLimits: 1,
        waitMs: 6 * minute,
        retryAt: new Date(start + 6 * minute).toISOString(),
      });

      expect(info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "feed_collection", status: "rate_limited" }),
      );

      vi.setSystemTime(start + 5 * minute);
      await expect(drain(f.run())).resolves.toMatchObject({ status: "deferred" });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: "feed_collection", reads: 0, backoffSkipped: true }),
      );
      expect(f.sns.send).not.toHaveBeenCalled();

      vi.setSystemTime(start + 6 * minute);
      await expect(drain(f.run())).rejects.toThrow("blocked");
      expect(warn).toHaveBeenLastCalledWith({
        event: "feed_rate_limited",
        request: "sequence",
        httpStatus: 403,
        reason: "forbidden",
        retryAfterMs: 0,
        consecutiveRateLimits: 2,
        waitMs: 10 * minute,
        retryAt: new Date(start + 16 * minute).toISOString(),
      });

      vi.setSystemTime(start + 16 * minute);
      upstream();
      await drain(f.run());
      expect(info).toHaveBeenCalledWith({
        event: "feed_rate_limit_recovered",
        previousConsecutiveRateLimits: 2,
        response: "ok",
      });
      expect(info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "feed_collection",
          status: "collected",
          processed: 1,
          publishedCursor: 101,
          nextSequence: 101,
          backoffSkipped: false,
        }),
      );
      const budget = f.rows.get("FEED#READ_BUDGET");
      expect(JSON.parse(budget?.["body"]?.S ?? "{}")).toMatchObject({ consecutiveRateLimits: 0 });
    } finally {
      warn.mockRestore();
      info.mockRestore();
    }
  });

  it("reads again in the next run after a lost connection", async () => {
    const fetch = upstream();
    const f = fixture();
    await drain(f.run());
    fetch.mockClear();
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(drain(f.run())).rejects.toThrow("did not answer");
      expect(error).toHaveBeenCalledOnce();
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ event: "feed_collection", status: "failed", reads: 1 }),
      );
    } finally {
      error.mockRestore();
    }
    expect(fetch).toHaveBeenCalledTimes(1);
    await drain(f.run());
    expect(fetch.mock.calls.length).toBeGreaterThan(1);
  });
});

it("restores hourly history and publishes it before the trimmed latest file", async () => {
  upstream();
  const f = fixture();
  await drain(f.run());
  vi.setSystemTime(start + 60 * 60 * 1000 + 10_000);
  f.writes.length = 0;
  await drain(f.run());
  const history = prefix + "files/killmails/v1/systems/30000142/history.json";
  const latest = prefix + "files/killmails/v1/latest.json";
  expect(f.objects.has(history)).toBe(true);
  expect(f.writes.indexOf(history)).toBeLessThan(f.writes.indexOf(latest));
  const body = JSON.parse(gunzipSync(required(f.objects.get(history)).bytes).toString()) as {
    killmails: { id: number }[];
  };
  expect(body.killmails.map((kill) => kill.id)).toEqual([42]);
});

it("keeps older history, and repeats a run that stopped after writing it", async () => {
  upstream();
  const f = fixture();
  const history = prefix + "files/killmails/v1/systems/30000142/history.json";
  const at = new Date(start - 60_000).toISOString();
  const nobody = {
    characterId: null,
    corporationId: null,
    allianceId: null,
    shipTypeId: null,
    shipGroupId: null,
  };
  const old = {
    id: 7,
    sequence: 90,
    systemId: 30000142,
    occurredAt: at,
    publishedAt: at,
    totalValue: 1,
    victim: nobody,
    attackers: [],
  };
  const file = {
    v: 1,
    systemId: 30000142,
    updatedAt: at,
    names: {},
    tickers: {},
    killmails: [old],
  };
  f.objects.set(history, { bytes: gzipSync(JSON.stringify(file)), metadata: {}, etag: "old" });
  await drain(f.run());
  vi.setSystemTime(start + 60 * 60 * 1000 + 10_000);
  f.failHistoryProgress(true);
  await expect(drain(f.run())).rejects.toThrow("progress failure");
  f.failHistoryProgress(false);
  await drain(f.run());
  const body = JSON.parse(gunzipSync(required(f.objects.get(history)).bytes).toString()) as {
    killmails: { id: number }[];
  };
  expect(body.killmails.map((kill) => kill.id)).toEqual([42, 7]);
  expect(f.writes.filter((key) => key === history)).toHaveLength(1);
  expect(f.writes.some((key) => key.includes("/history/"))).toBe(false);
  expect(f.checkpoint()?.pending).toBeNull();
});

describe("recovery without an operator", () => {
  const published = prefix + "files/killmails/v1/latest.json";
  const minutes = 60_000;
  const checkpointOf = (id: unknown) => `${prefix}internal/${String(id)}/checkpoint`;
  const later = () => vi.setSystemTime(Date.now() + 5 * minutes);
  const json = (bytes: Uint8Array) =>
    JSON.parse(gunzipSync(bytes).toString()) as Record<string, unknown>;
  const zip = (value: unknown) => gzipSync(JSON.stringify(value));
  const lastCursor = (f: ReturnType<typeof fixture>) =>
    Number(json(required(f.objects.get(published)).bytes)["lastCursor"]);
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
  });

  /** The same checkpoint as an earlier version of the state would have saved it. */
  function oldShape(bytes: Uint8Array) {
    const body = json(bytes);
    const state = json(Buffer.from(String(body["state"]), "base64"));
    return zip({ ...body, state: zip({ ...state, v: 1 }).toString("base64") });
  }

  it.each([
    ["an old shape", oldShape],
    ["damaged bytes", () => Uint8Array.of(1, 2, 3)],
    ["a missing object", () => null],
  ])("starts over from %s and never moves the cursor back", async (_name, damage) => {
    upstream();
    const f = fixture();
    await drain(f.run());
    const before = lastCursor(f);
    const generation = f.checkpoint()?.generation;
    const key = checkpointOf(generation);
    const old = required(f.objects.get(key));
    const bytes = damage(old.bytes);
    if (bytes === null) f.objects.delete(key);
    else f.objects.set(key, { ...old, bytes });

    later();
    expect(await drain(f.run())).toMatchObject({ status: "collected" });
    expect(f.checkpoint()?.pending).toBeNull();
    expect(f.checkpoint()?.generation).not.toBe(generation);
    expect(lastCursor(f)).toBe(before + 1);
    expect(f.sns.send.mock.calls.at(-1)?.[0].input.Message).toContain(
      `"cursor":${String(before + 1)}`,
    );
    expect(warn).toHaveBeenCalledWith({ event: "feed_state_dropped" });

    warn.mockClear();
    later();
    await drain(f.run());
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["checkpoint", "latest"])(
    "starts over when the %s of a half-published generation is missing",
    async (name) => {
      upstream();
      const f = fixture();
      f.failLatest(true);
      await expect(drain(f.run())).rejects.toThrow("latest failure");
      f.failLatest(false);
      const pending = String(f.checkpoint()?.pending?.id);
      f.objects.delete(`${prefix}internal/${pending}/${name}`);
      later();
      expect(await drain(f.run())).toMatchObject({ status: "collected" });
      expect(f.checkpoint()?.pending).toBeNull();
      expect(f.checkpoint()?.generation).not.toBe(pending);
    },
  );

  it.each([
    ["a timeout", Object.assign(new Error("transient"), { name: "TimeoutError" })],
    ["a lost connection", Object.assign(new Error("transient"), { code: "ECONNRESET" })],
    ...[500, 503].map((httpStatusCode) => [
      `a ${String(httpStatusCode)}`,
      Object.assign(new Error("transient"), { name: "Unknown", $metadata: { httpStatusCode } }),
    ]),
  ] as [string, Error][])("keeps everything on %s", async (_name, error) => {
    const fetch = upstream();
    const f = fixture();
    await drain(f.run());
    const row = structuredClone(f.rows.get("FEED#CHECKPOINT"));
    later();
    fetch.mockClear();
    f.failNextFeedObject(error);
    await expect(drain(f.run())).rejects.toBe(error);
    expect(f.rows.get("FEED#CHECKPOINT")).toEqual(row);
    expect(fetch).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    later();
    await drain(f.run());
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not start numbering anew while the published file cannot be asked for", async () => {
    const fetch = upstream();
    const f = fixture();
    f.failNextFeedObject(new Error("transient"));
    await expect(drain(f.run())).rejects.toThrow("transient");
    expect(fetch).not.toHaveBeenCalled();
    expect(f.checkpoint()).toBeNull();
  });

  it("starts over from an unreadable checkpoint row and read budget", async () => {
    upstream();
    const f = fixture();
    await drain(f.run());
    const before = lastCursor(f);
    for (const row of f.rows.values()) row["shape"] = { N: "9" };
    later();
    expect(await drain(f.run())).toMatchObject({ status: "collected" });
    expect(f.checkpoint()?.pending).toBeNull();
    expect(lastCursor(f)).toBe(before + 1);
  });

  it("rebuilds only the system whose history is damaged", async () => {
    upstream(30000144);
    const f = fixture();
    const historyKey = (id: number) =>
      `${prefix}files/killmails/v1/systems/${String(id)}/history.json`;
    const old = {
      id: 7,
      sequence: 90,
      systemId: 30000144,
      occurredAt: new Date(start - minutes).toISOString(),
      publishedAt: new Date(start - minutes).toISOString(),
      totalValue: 1,
      victim: {
        characterId: null,
        corporationId: null,
        allianceId: null,
        shipTypeId: null,
        shipGroupId: null,
      },
      attackers: [],
    };
    const good = {
      v: 1,
      systemId: 30000144,
      updatedAt: old.occurredAt,
      names: {},
      tickers: {},
      killmails: [old],
    };
    f.objects.set(historyKey(30000144), { bytes: zip(good), metadata: {}, etag: "good" });
    f.objects.set(historyKey(30000142), { bytes: zip({ v: 0 }), metadata: {}, etag: "bad" });
    await drain(f.run());
    vi.setSystemTime(start + 61 * minutes);
    await drain(f.run());
    const ids = (system: number) =>
      (
        json(required(f.objects.get(historyKey(system))).bytes)["killmails"] as { id: number }[]
      ).map(({ id }) => id);
    expect(ids(30000142)).toEqual([42]);
    expect(ids(30000144)).toEqual([41, 7]);
    const put = f.s3.send.mock.calls
      .map(([command]) => command)
      .find((c) => c instanceof PutObjectCommand && c.input.Key === historyKey(30000142));
    expect(put?.input).toMatchObject({ IfMatch: "bad" });
    expect(warn.mock.calls).toEqual([[{ event: "feed_history_rebuilt", systemId: 30000142 }]]);
  });
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing synthetic value");
  return value;
}
function inputUrl(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof URL) return value.href;
  if (value instanceof Request) return value.url;
  throw new Error("Invalid synthetic URL");
}
