import { describe, expect, it, vi } from "vitest";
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
const record = (id: string, body: unknown = frame) => ({
  eventSource: "aws:sqs",
  eventSourceARN: arn,
  messageId: id,
  body: JSON.stringify(body),
});
const connection = (id: string): FanoutConnection => ({
  id,
  hash: "s",
  binding: "b",
  expiresAt: 1000,
});
function setup(...pages: FanoutConnection[][]) {
  const ports = {
    decode: vi.fn<FanoutDelivery["decode"]>().mockReturnValue(Buffer.from(JSON.stringify(frame))),
    async *pages() {
      for (const page of pages) yield await Promise.resolve(page);
    },
    eligible: vi.fn<FanoutDelivery["eligible"]>().mockResolvedValue(true),
    post: vi.fn<FanoutDelivery["post"]>().mockResolvedValue("sent"),
    close: vi.fn<FanoutDelivery["close"]>().mockResolvedValue(undefined),
    prune: vi.fn<FanoutDelivery["prune"]>().mockResolvedValue(undefined),
  };
  return { ports, run: createFanoutHandler(arn, ports, () => 500) };
}
describe("SQS killmail fanout", () => {
  it("sends a projected public frame only to eligible connections on every page", async () => {
    const { ports, run } = setup(
      [connection("A"), { ...connection("expired"), expiresAt: 500 }, connection("logged-out")],
      [connection("disconnected"), connection("B")],
    );
    ports.eligible.mockImplementation((x) => Promise.resolve(x.id !== "logged-out"));
    ports.post.mockImplementation((id) => Promise.resolve(id === "disconnected" ? "gone" : "sent"));
    expect(
      await run({ Records: [record("1", { ...frame, privateContext: "not on the wire" })] }),
    ).toEqual({ batchItemFailures: [] });
    expect(ports.post.mock.calls.map(([id]) => id)).toEqual(["A", "disconnected", "B"]);
    expect(JSON.parse(Buffer.from(ports.post.mock.calls[0]?.[1] ?? []).toString())).toEqual(frame);
    expect(ports.close.mock.calls.map(([id]) => id).sort()).toEqual(["expired", "logged-out"]);
    expect(ports.prune.mock.calls.map(([x]) => x.id).sort()).toEqual([
      "disconnected",
      "expired",
      "logged-out",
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
});
