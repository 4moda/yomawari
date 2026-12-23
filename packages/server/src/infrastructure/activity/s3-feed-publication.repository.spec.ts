import { gzipSync } from "node:zlib";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { UnreadableFeedGeneration } from "../../application/activity/feed-publication.port";
import {
  S3FeedPublicationRepository,
  type FeedPublicationS3Client,
} from "./s3-feed-publication.repository";

const account = "123456789012";
const generation = "bfcf5a18-4b5c-4d93-af34-4f792f7fb559";
const source = `feed/yomawari/dev/internal/${generation}`;
const gzip = gzipSync('{"v":1}');
const raw =
  '{  "v":1,"id":"fixed","type":"killmail.observed","at":"2026-01-01T00:00:00Z","killmails":[],"omitted":[{"id":82,"sequence":7,"systemId":42,"occurredAt":"2026-01-01T00:00:00Z","cursor":5}],"names":{},"tickers":{} }';

type MockS3Response = HeadObjectCommandOutput & {
  Body?: { transformToWebStream(): ReadableStream<Uint8Array> };
};

function mockS3(headError?: Error) {
  const rows = new Map<
    string,
    { bytes: Uint8Array; metadata?: Record<string, string>; etag: string }
  >();
  let version = 0;
  const send = vi.fn(
    (command: GetObjectCommand | HeadObjectCommand | PutObjectCommand): Promise<MockS3Response> => {
      const key = command.input.Key;
      if (!key) return Promise.reject(new Error("Missing test key"));
      const old = rows.get(key);
      if (command instanceof PutObjectCommand) {
        const body = command.input.Body;
        if (!(body instanceof Uint8Array)) return Promise.reject(new Error("Missing test bytes"));
        if (
          (old && command.input.IfNoneMatch === "*") ||
          (command.input.IfMatch !== undefined && command.input.IfMatch !== old?.etag)
        ) {
          return Promise.reject(Object.assign(new Error("exists"), { name: "PreconditionFailed" }));
        }
        rows.set(key, {
          bytes: body,
          etag: String(++version),
          ...(command.input.Metadata === undefined ? {} : { metadata: command.input.Metadata }),
        });
        return Promise.resolve({ $metadata: {} });
      }
      if (command instanceof HeadObjectCommand && headError) return Promise.reject(headError);
      if (!old)
        return Promise.reject(
          Object.assign(new Error("Missing test object"), { name: "Forbidden" }),
        );
      return Promise.resolve({
        $metadata: {},
        ContentLength: old.bytes.byteLength,
        ETag: old.etag,
        ...(old.metadata === undefined ? {} : { Metadata: old.metadata }),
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
      });
    },
  );
  return { repo: new S3FeedPublicationRepository("dev", account, { send }), send, rows };
}

describe("private S3 Feed publication", () => {
  it("replaces only the history it read, also when its content is unusable", async () => {
    const { repo, rows } = mockS3();
    const key = "feed/yomawari/dev/files/killmails/v1/systems/42/history.json";
    const history = {
      v: 1,
      systemId: 42,
      updatedAt: "2026-01-01T00:00:00.000Z",
      names: {},
      tickers: {},
      killmails: [],
    };
    const bytes = gzipSync(JSON.stringify(history));
    // Without ListBucket S3 answers 403 for a missing file: only a create may follow.
    await expect(repo.readHistory(42)).resolves.toBeNull();
    await repo.writeHistory(generation, 42, bytes, null);
    await expect(repo.writeHistory(generation, 42, bytes, null)).rejects.toThrow("exists");
    const read = await repo.readHistory(42);
    expect(read).toEqual({ history, etag: "1", generation });
    await repo.writeHistory(generation, 42, bytes, "1");
    await expect(repo.writeHistory(generation, 42, bytes, "1")).rejects.toThrow("exists");

    rows.set(key, { bytes: gzipSync(JSON.stringify({ ...history, systemId: 43 })), etag: "9" });
    await expect(repo.readHistory(42)).resolves.toMatchObject({ history: null, etag: "9" });
    await repo.writeHistory(generation, 42, bytes, "9");
    await expect(repo.readHistory(42)).resolves.toMatchObject({ history });
  });

  it("reads the published cursor only from a usable latest file", async () => {
    const { repo, rows, send } = mockS3();
    const key = "feed/yomawari/dev/files/killmails/v1/latest.json";
    await expect(repo.readPublishedCursor()).resolves.toBeNull();
    rows.set(key, { bytes: gzipSync('{"v":1,"lastCursor":7}'), etag: "1" });
    await expect(repo.readPublishedCursor()).resolves.toBe(7);
    rows.set(key, { bytes: Uint8Array.of(1), etag: "2" });
    await expect(repo.readPublishedCursor()).resolves.toBeNull();
    send.mockRejectedValueOnce(new Error("timeout"));
    await expect(repo.readPublishedCursor()).rejects.toThrow("timeout");
  });

  it.each([
    [403, UnreadableFeedGeneration],
    [404, UnreadableFeedGeneration],
    [500, "from S3"],
    [503, "from S3"],
  ])(
    "tells a missing staged file from a failed request on %i",
    async (httpStatusCode, expected) => {
      const { repo, send } = mockS3();
      send.mockRejectedValue(
        Object.assign(new Error("from S3"), { $metadata: { httpStatusCode } }),
      );
      await expect(repo.readCheckpoint(generation)).rejects.toThrow(expected);
      await expect(repo.publishLatest(generation)).rejects.toThrow(expected);
    },
  );

  it("creates staged bytes only once and allows identical restaging, not replacement", async () => {
    expectTypeOf<S3Client>().toExtend<FeedPublicationS3Client>();
    const { repo, send } = mockS3();
    const part = { kind: "checkpoint" } as const;
    const checkpoint = Uint8Array.of(42);
    await repo.stage(generation, part, checkpoint);
    await repo.stage(generation, part, checkpoint);
    await expect(repo.stage(generation, part, Uint8Array.of(43))).rejects.toThrow("immutable");
    await expect(repo.readCheckpoint(generation)).resolves.toEqual(checkpoint);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      Bucket: "eve-common-web",
      ExpectedBucketOwner: account,
      Key: `${source}/checkpoint`,
      IfNoneMatch: "*",
      Body: checkpoint,
    });
  });

  it("publishes exact gzip bytes with the distinct latest and history cache contracts", async () => {
    const { repo, send } = mockS3();
    await repo.stage(generation, { kind: "latest" }, gzip);
    send.mockClear();
    await repo.writeHistory(generation, 42, Uint8Array.from(gzip), null);
    await repo.publishLatest(generation);
    expect(
      send.mock.calls
        .filter(([command]) => command instanceof PutObjectCommand)
        .map(([command]) => command.input),
    ).toEqual(
      [
        ["systems/42/history.json", "max-age=1200"],
        ["latest.json", "no-cache, no-store"],
      ].map(([file, CacheControl]) => ({
        Bucket: "eve-common-web",
        ExpectedBucketOwner: account,
        Key: `feed/yomawari/dev/files/killmails/v1/${file ?? ""}`,
        Body: Uint8Array.from(gzip),
        ContentType: "application/json",
        ContentEncoding: "gzip",
        CacheControl,
        IfNoneMatch: "*",
        Metadata: { generation },
      })),
    );
  });

  it.each([403, 404])(
    "only creates on an unnamed HEAD %i and cannot overwrite",
    async (httpStatusCode) => {
      const { repo, send } = mockS3(
        Object.assign(new Error(), { name: "Unknown", $metadata: { httpStatusCode } }),
      );
      await repo.stage(generation, { kind: "latest" }, gzip);
      await repo.publishLatest(generation);
      expect(send.mock.calls.at(-1)?.[0].input).toMatchObject({ IfNoneMatch: "*" });
      await expect(repo.publishLatest(generation)).rejects.toMatchObject({
        name: "PreconditionFailed",
      });
    },
  );

  it("propagates a transient HEAD error without attempting to write", async () => {
    const error = Object.assign(new Error(), {
      name: "Unknown",
      $metadata: { httpStatusCode: 503 },
    });
    const { repo, send } = mockS3(error);
    await repo.stage(generation, { kind: "latest" }, gzip);
    send.mockClear();
    await expect(repo.publishLatest(generation)).rejects.toBe(error);
    expect(send.mock.calls.some(([command]) => command instanceof PutObjectCommand)).toBe(false);
  });

  it("skips the same published generation and conditionally replaces the observed older file", async () => {
    const { repo, send, rows } = mockS3();
    await repo.stage(generation, { kind: "latest" }, gzip);
    await repo.publishLatest(generation);
    const previous = rows.get("feed/yomawari/dev/files/killmails/v1/latest.json");
    if (!previous) throw new Error("Missing published file");
    send.mockClear();
    await repo.publishLatest(generation);
    expect(send.mock.calls.some(([command]) => command instanceof PutObjectCommand)).toBe(false);

    const next = "8060994f-98ac-4ad9-8f12-59f5496efc55";
    await repo.stage(next, { kind: "latest" }, gzipSync('{"v":1,"lastCursor":2}'));
    await repo.publishLatest(next);
    const put = send.mock.calls.at(-1)?.[0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put?.input).toMatchObject({ IfMatch: previous.etag, Metadata: { generation: next } });
  });

  it("does not publish a staged object whose stream exceeds its reported size", async () => {
    const { repo, send } = mockS3();
    send.mockResolvedValueOnce({
      $metadata: {},
      ContentLength: 1,
      Body: {
        transformToWebStream: () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(gzip);
              controller.close();
            },
          }),
      },
    });
    await expect(repo.publishLatest(generation)).rejects.toThrow("Oversize staged Feed body");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not regenerate raw event bytes or allow unqualified storage paths", async () => {
    const { repo, rows } = mockS3();
    await repo.stage(generation, { kind: "notification" }, new TextEncoder().encode(raw));
    expect(await repo.readNotification(generation)).toBe(raw);
    expect(await repo.readNotification(generation)).toBe(raw);
    await expect(repo.readCheckpoint("../escape")).rejects.toThrow("generation ID");
    expect([...rows.keys()]).toEqual([`${source}/notification`]);
    await expect(repo.stage(generation, { kind: "latest" }, Uint8Array.of(1))).rejects.toThrow(
      "gzip",
    );
  });
});
