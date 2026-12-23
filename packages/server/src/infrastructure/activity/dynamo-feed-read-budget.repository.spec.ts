import { GetItemCommand, PutItemCommand, type DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  DynamoFeedReadBudgetRepository,
  type FeedReadBudgetDynamoClient,
} from "./dynamo-feed-read-budget.repository";

const oldState = {
  lastRequestMs: 10,
  sequenceAskedMs: 0,
  blockedUntilMs: 0,
  missesMs: [8, 9],
};
const state = { ...oldState, consecutiveRateLimits: 2 };
const row = {
  pk: { S: "FEED#READ_BUDGET" },
  shape: { N: "1" },
  body: { S: JSON.stringify(state) },
};

describe("DynamoDB Feed read budget", () => {
  it("uses a consistent exact Phase key", async () => {
    expectTypeOf<DynamoDBClient>().toExtend<FeedReadBudgetDynamoClient>();
    const send = vi.fn((command: GetItemCommand | PutItemCommand) =>
      Promise.resolve(
        command instanceof GetItemCommand ? { Item: row, $metadata: {} } : { $metadata: {} },
      ),
    );
    const repo = new DynamoFeedReadBudgetRepository("dev", { send });
    await expect(repo.load()).resolves.toEqual(state);
    await repo.save(state);
    expect(send.mock.calls.map(([command]) => command.input)).toEqual([
      { TableName: "eve-yomawari-dev-feed-state", Key: { pk: row.pk }, ConsistentRead: true },
      { TableName: "eve-yomawari-dev-feed-state", Item: row },
    ]);
  });

  it("reads a row saved by an earlier version, without its hour counter and pending mark", async () => {
    const saved = {
      ...oldState,
      hour: { startMs: 0, misses: 49, sequenceRequests: 5 },
      pendingUntilMs: Date.now() + 24 * 60 * 60_000,
    };
    const revision = { S: "3707c6e9-1593-4428-a283-133f92c873ea" };
    const send = vi.fn(() =>
      Promise.resolve({
        Item: { ...row, revision, body: { S: JSON.stringify(saved) } },
        $metadata: {},
      }),
    );
    const repo = new DynamoFeedReadBudgetRepository("dev", { send });
    await expect(repo.load()).resolves.toEqual({ ...state, consecutiveRateLimits: 0 });
  });

  it("takes unusable stored content as no record, but reports a failed read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unordered = { S: JSON.stringify({ ...state, missesMs: [9, 8] }) };
    const send = vi
      .fn()
      .mockResolvedValueOnce({ Item: { ...row, shape: { N: "2" } } })
      .mockResolvedValueOnce({ Item: { ...row, body: unordered } })
      .mockRejectedValueOnce(new Error("timeout"));
    const repo = new DynamoFeedReadBudgetRepository("prd", { send });
    await expect(repo.load()).resolves.toBeNull();
    await expect(repo.load()).resolves.toBeNull();
    await expect(repo.load()).rejects.toThrow("timeout");
    expect(warn.mock.calls).toEqual(
      Array(2).fill(["Unreadable Feed read budget ignored (event=feed_read_budget_ignored)"]),
    );
    warn.mockRestore();
  });

  it("propagates a failed save", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("timeout"));
    const repo = new DynamoFeedReadBudgetRepository("dev", { send });
    await expect(repo.save(state)).rejects.toThrow("timeout");
  });
});
