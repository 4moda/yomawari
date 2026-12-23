import { gunzipSync, gzipSync } from "node:zlib";
import { GetItemCommand, PutItemCommand, type AttributeValue } from "@aws-sdk/client-dynamodb";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { PublishCommand } from "@aws-sdk/client-sns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFeedLambdaHandler } from "./aws-feed-entry";

const start = Date.parse("2026-01-01T00:00:00Z");
const prefix = "feed/yomawari/dev/";
const env = {
  YOMAWARI_PHASE: "dev",
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_FEED_INTERVAL_MINUTES: "5",
};
const arn = "arn:aws:lambda:ap-northeast-1:123456789012:function:eve-yomawari-dev-feed:live";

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
        expect(key.startsWith(prefix)).toBe(true);
        expect(command.input.ExpectedBucketOwner).toBe("123456789012");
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
                  transformToWebStream: () =>
                    new ReadableStream<Uint8Array>({
                      start(controller) {
                        controller.enqueue(old.bytes);
                        controller.close();
                      },
                    }),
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
      {},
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
    sns,
    writes,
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

function upstream() {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    await Promise.resolve();
    if (inputUrl(url).endsWith("sequence.json")) return Response.json({ sequence: 100 });
    if (inputUrl(url).endsWith("/100.json"))
      return Response.json({
        killmail_id: 42,
        uploaded_at: start / 1000,
        esi: {
          solar_system_id: 30000142,
          killmail_time: new Date(start).toISOString(),
          victim: {},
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

  it("persists a 429 block and a fresh invocation makes no upstream request", async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 429 })));
    vi.stubGlobal("fetch", fetch);
    const f = fixture();
    await expect(drain(f.run())).rejects.toThrow("blocked");
    fetch.mockClear();
    await drain(f.run());
    expect(fetch).not.toHaveBeenCalled();
    expect(f.sns.send).not.toHaveBeenCalled();
  });

  it("reads again in the next run after a lost connection", async () => {
    const fetch = upstream();
    const f = fixture();
    await drain(f.run());
    fetch.mockClear();
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(drain(f.run())).rejects.toThrow("did not answer");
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

it("halts before upstream reads on a damaged committed snapshot", async () => {
  const fetch = upstream();
  const f = fixture();
  await drain(f.run());
  const id = f.checkpoint()?.generation;
  const key = prefix + "internal/" + String(id) + "/checkpoint";
  const old = required(f.objects.get(key));
  f.objects.set(key, { ...old, bytes: Uint8Array.of(1, 2, 3) });
  fetch.mockClear();
  await expect(drain(f.run())).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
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
