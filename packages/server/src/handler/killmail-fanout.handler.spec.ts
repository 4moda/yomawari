import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  createFanoutHandler,
  type FanoutConnection,
  type FanoutDelivery,
} from "./killmail-fanout.handler";

const arn = "arn:aws:sqs:us-west-2:123456789012:eve-yomawari-dev-fanout";
const frame = {
  v: 1,
  type: "killmail.observed",
  id: "notification",
  at: "2026-01-01T01:02:03Z",
  killmails: [],
  names: {},
  tickers: {},
};
const record = (id: string, body: unknown = frame, attributes: Record<string, string> = {}) => ({
  eventSource: "aws:sqs",
  eventSourceARN: arn,
  messageId: id,
  attributes: { ApproximateReceiveCount: "2" },
  body: JSON.stringify(body),
  messageAttributes: Object.fromEntries(
    Object.entries(attributes).map(([key, stringValue]) => [key, { stringValue }]),
  ),
});
const connection = (id: string): FanoutConnection => ({
  id,
  hash: "s",
  binding: "b",
  expiresAt: 1000,
});
function setup(...pages: FanoutConnection[][]) {
  const ports = {
    decode: vi
      .fn<FanoutDelivery["decode"]>()
      .mockReturnValue({ id: frame.id, bytes: Buffer.from(JSON.stringify(frame)) }),
    pages: vi.fn<FanoutDelivery["pages"]>().mockResolvedValue(pages),
    enqueue: vi.fn<FanoutDelivery["enqueue"]>().mockResolvedValue(undefined),
    eligible: vi.fn<FanoutDelivery["eligible"]>().mockResolvedValue(true),
    post: vi.fn<FanoutDelivery["post"]>().mockResolvedValue("sent"),
    close: vi.fn<FanoutDelivery["close"]>().mockResolvedValue(undefined),
    prune: vi.fn<FanoutDelivery["prune"]>().mockResolvedValue(undefined),
  };
  return { ports, run: createFanoutHandler(arn, ports, () => 500) };
}
describe("SQS killmail fanout", () => {
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it("sends a projected public frame only to eligible connections on every page of a range", async () => {
    const { ports, run } = setup(
      [connection("A"), { ...connection("expired"), expiresAt: 500 }, connection("logged-out")],
      [connection("disconnected"), connection("B")],
    );
    ports.eligible.mockImplementation((x) => Promise.resolve(x.id !== "logged-out"));
    ports.post.mockImplementation((id) => Promise.resolve(id === "disconnected" ? "gone" : "sent"));
    expect(await run({ Records: [record("1", frame, { from: "A", to: "B" })] })).toEqual({
      batchItemFailures: [],
    });
    expect(ports.post.mock.calls.map(([id]) => id)).toEqual(["A", "disconnected", "B"]);
    expect(JSON.parse(Buffer.from(ports.post.mock.calls[0]?.[1] ?? []).toString())).toEqual(frame);
    expect(ports.close.mock.calls.map(([id]) => id).sort()).toEqual(["expired", "logged-out"]);
    expect(ports.prune.mock.calls.map(([x]) => x.id).sort()).toEqual([
      "disconnected",
      "expired",
      "logged-out",
    ]);
    expect(console.info).toHaveBeenCalledWith({
      event: "fanout",
      notificationId: "notification",
      messageId: "1",
      receiveCount: 2,
      ignored: 0,
      noTargets: 0,
      splitAttempted: 0,
      splitConfirmed: 0,
      sent: 2,
      gone: 1,
      ineligible: 2,
      pruned: 3,
      failures: {},
    });
  });
  it("splits several pages into one message each and sends nothing itself", async () => {
    const { ports, run } = setup(
      [connection("a"), connection("b"), connection("c")],
      [connection("d")],
    );
    expect(await run({ Records: [record("1")] })).toEqual({ batchItemFailures: [] });
    expect(ports.pages).toHaveBeenCalledWith(undefined);
    expect(ports.enqueue.mock.calls.map(([, range]) => range)).toEqual([
      { from: "a", to: "c" },
      { from: "d", to: "d" },
    ]);
    expect(JSON.parse(Buffer.from(ports.enqueue.mock.calls[0]?.[0] ?? []).toString())).toEqual(
      frame,
    );
    expect(ports.post).not.toHaveBeenCalled();
    ports.enqueue.mockRejectedValueOnce(new Error("throttled"));
    expect((await run({ Records: [record("2")] })).batchItemFailures).toHaveLength(1);
    expect(warn.mock.calls).toEqual([
      [
        {
          event: "fanout",
          notificationId: "notification",
          messageId: "2",
          receiveCount: 2,
          ignored: 0,
          noTargets: 0,
          splitAttempted: 2,
          splitConfirmed: 1,
          sent: 0,
          gone: 0,
          ineligible: 0,
          pruned: 0,
          failures: { enqueue: 1 },
        },
      ],
    ]);
  });
  it("sends to one range only and never splits it again", async () => {
    // New connections can push a range over one page.
    const { ports, run } = setup([connection("a")], [connection("b")]);
    const range = { from: "a", to: "b" };
    expect(await run({ Records: [record("1", frame, range)] })).toEqual({ batchItemFailures: [] });
    expect(ports.pages).toHaveBeenCalledWith(range);
    expect(ports.post).toHaveBeenCalledTimes(2);
    expect(ports.enqueue).not.toHaveBeenCalled();
    // Half a range must not count as a new notification, which would be split again.
    const half = await run({ Records: [record("2", frame, { from: "a" })] });
    expect(half.batchItemFailures).toHaveLength(1);
    expect(ports.pages).toHaveBeenCalledOnce();
  });
  it("logs stage and status counts without private details, in one line per message", async () => {
    const { ports, run } = setup([connection("secret-1"), connection("secret-2"), connection("c")]);
    ports.post
      .mockRejectedValueOnce(
        Object.assign(new TypeError("secret-1 failed"), { $metadata: { httpStatusCode: 429 } }),
      )
      .mockRejectedValueOnce(new TypeError("secret-2 failed"))
      .mockRejectedValueOnce(new RangeError("body"));
    await run({ Records: [record("1")] });
    expect(warn.mock.calls).toEqual([
      [
        {
          event: "fanout",
          notificationId: "notification",
          messageId: "1",
          receiveCount: 2,
          ignored: 0,
          noTargets: 0,
          splitAttempted: 0,
          splitConfirmed: 0,
          sent: 0,
          gone: 0,
          ineligible: 0,
          pruned: 0,
          failures: { "post:429": 1, post: 2 },
        },
      ],
    ]);
  });
  it("sends to 50 connections at a time", async () => {
    const { ports, run } = setup(Array.from({ length: 60 }, (_, i) => connection(String(i))));
    let active = 0;
    let most = 0;
    ports.post.mockImplementation(async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return "sent";
    });
    expect(await run({ Records: [record("1")] })).toEqual({ batchItemFailures: [] });
    expect(ports.post).toHaveBeenCalledTimes(60);
    expect(most).toBe(50);
  });
  it("retries errors per record, ignores skipped events, and never processes a foreign queue", async () => {
    const { ports, run } = setup([connection("a")]);
    ports.decode
      .mockImplementationOnce(() => {
        throw new Error("Invalid event");
      })
      .mockReturnValueOnce(null);
    const result = await run({
      Records: [
        record("invalid"),
        record("ignored"),
        { ...record("foreign"), eventSourceARN: arn.replace("dev", "prd") },
        record("ok"),
      ],
    });
    expect(result.batchItemFailures.map((x) => x.itemIdentifier)).toEqual(["invalid", "foreign"]);
    expect(ports.decode).toHaveBeenCalledTimes(3);
    expect(ports.post).toHaveBeenCalledTimes(1);
  });
  it("retries read/send/prune failures, never prunes on transient send; still attempts other recipients", async () => {
    const { ports, run } = setup([connection("retry"), connection("gone"), connection("ok")]);
    ports.post.mockRejectedValueOnce(new Error("throttled")).mockResolvedValueOnce("gone");
    ports.prune.mockRejectedValueOnce(new Error("conflict"));
    expect(await run({ Records: [record("a"), record("b")] })).toEqual({
      batchItemFailures: [{ itemIdentifier: "a" }],
    });
    expect(ports.prune.mock.calls.map(([x]) => x.id)).toEqual(["gone"]);
    ports.eligible.mockRejectedValueOnce(new Error("unavailable"));
    expect((await run({ Records: [record("c")] })).batchItemFailures).toHaveLength(1);
    // A record that could not be closed stays listed, so the retry can close it.
    ports.prune.mockClear();
    ports.eligible.mockResolvedValueOnce(false);
    ports.close.mockRejectedValueOnce(new Error("throttled"));
    expect((await run({ Records: [record("d")] })).batchItemFailures).toHaveLength(1);
    expect(ports.prune).not.toHaveBeenCalled();
  });
  it("counts a notification with no connections, without attempting a delivery", async () => {
    const { ports, run } = setup();
    expect(await run({ Records: [record("empty")] })).toEqual({ batchItemFailures: [] });
    expect(ports.post).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith({
      event: "fanout",
      notificationId: "notification",
      messageId: "empty",
      receiveCount: 2,
      ignored: 0,
      noTargets: 1,
      splitAttempted: 0,
      splitConfirmed: 0,
      sent: 0,
      gone: 0,
      ineligible: 0,
      pruned: 0,
      failures: {},
    });
  });
});
