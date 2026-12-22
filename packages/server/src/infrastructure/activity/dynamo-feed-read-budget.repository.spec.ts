import { GetItemCommand, PutItemCommand, type DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  DynamoFeedReadBudgetRepository,
  type FeedReadBudgetDynamoClient,
} from "./dynamo-feed-read-budget.repository";

const revision = "3707c6e9-1593-4428-a283-133f92c873ea";
const state = {
  lastRequestMs: 10,
  sequenceAskedMs: 0,
  blockedUntilMs: 0,
  pendingUntilMs: 1_000,
  missesMs: [8, 9],
};
const row = {
  pk: { S: "FEED#READ_BUDGET" },
  shape: { N: "1" },
  revision: { S: revision },
  body: { S: JSON.stringify(state) },
};

describe("DynamoDB Feed read budget", () => {
  it("uses a consistent exact Phase key and conditional writes", async () => {
    expectTypeOf<DynamoDBClient>().toExtend<FeedReadBudgetDynamoClient>();
    const send = vi.fn((command: GetItemCommand | PutItemCommand) =>
      Promise.resolve(
        command instanceof GetItemCommand ? { Item: row, $metadata: {} } : { $metadata: {} },
      ),
    );
    const repo = new DynamoFeedReadBudgetRepository("dev", { send });
    await expect(repo.load()).resolves.toEqual({ revision, state });
    await expect(repo.compareAndSet(null, { revision, state })).resolves.toBe(true);
    await expect(repo.compareAndSet(revision, { revision, state })).resolves.toBe(true);
    expect(send.mock.calls.map(([command]) => command.input)).toEqual([
      { TableName: "eve-yomawari-dev-feed-state", Key: { pk: row.pk }, ConsistentRead: true },
      {
        TableName: "eve-yomawari-dev-feed-state",
        Item: row,
        ConditionExpression: "attribute_not_exists(pk)",
      },
      {
        TableName: "eve-yomawari-dev-feed-state",
        Item: row,
        ConditionExpression: "revision = :revision",
        ExpressionAttributeValues: { ":revision": { S: revision } },
      },
    ]);
  });

  it("drops the hour counter that earlier versions saved", async () => {
    const saved = { ...state, hour: { startMs: 0, misses: 49, sequenceRequests: 5 } };
    const send = vi.fn(() =>
      Promise.resolve({ Item: { ...row, body: { S: JSON.stringify(saved) } }, $metadata: {} }),
    );
    const repo = new DynamoFeedReadBudgetRepository("dev", { send });
    await expect(repo.load()).resolves.toEqual({ revision, state });
  });

  it("rejects malformed stored rate state instead of resetting the budget", async () => {
    const send = vi.fn(() =>
      Promise.resolve({ Item: { ...row, shape: { N: "2" } }, $metadata: {} }),
    );
    const repo = new DynamoFeedReadBudgetRepository("prd", { send });
    await expect(repo.load()).rejects.toThrow("Invalid persisted Feed request budget");
  });

  it("treats only a conditional race as an ordinary failed claim", async () => {
    const conditional = Object.assign(new Error("race"), {
      name: "ConditionalCheckFailedException",
    });
    const send = vi
      .fn()
      .mockRejectedValueOnce(conditional)
      .mockRejectedValueOnce(new Error("timeout"));
    const repo = new DynamoFeedReadBudgetRepository("dev", { send });
    await expect(repo.compareAndSet(revision, { revision, state })).resolves.toBe(false);
    await expect(repo.compareAndSet(revision, { revision, state })).rejects.toThrow("timeout");
  });
});
