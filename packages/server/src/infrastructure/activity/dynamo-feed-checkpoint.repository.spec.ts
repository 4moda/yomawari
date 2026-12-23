import { GetItemCommand, PutItemCommand, type DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { expect, expectTypeOf, it, vi } from "vitest";
import { DynamoFeedCheckpointRepository } from "./dynamo-feed-checkpoint.repository";
import type { FeedReadBudgetDynamoClient } from "./dynamo-feed-read-budget.repository";

const generation = "e6198ec7-f713-4ca6-ad4e-80499bfbc2f2";
const key = { pk: { S: "FEED#CHECKPOINT" } };

it("uses a different key in the same Phase table and advances only by revision", async () => {
  expectTypeOf<DynamoDBClient>().toExtend<FeedReadBudgetDynamoClient>();
  const saved = {
    ...key,
    shape: { N: "1" },
    revision: { N: "2" },
    body: { S: JSON.stringify({ generation, pending: null }) },
  };
  const send = vi.fn((command: GetItemCommand | PutItemCommand) =>
    Promise.resolve(
      command instanceof GetItemCommand ? { Item: saved, $metadata: {} } : { $metadata: {} },
    ),
  );
  const repo = new DynamoFeedCheckpointRepository("dev", { send });
  await expect(repo.load()).resolves.toEqual({ revision: 2, generation, pending: null });
  await expect(repo.compareAndSet(2, { revision: 3, generation, pending: null })).resolves.toBe(
    true,
  );
  expect(send.mock.calls.map(([command]) => command.input)).toEqual([
    { TableName: "eve-yomawari-dev-feed-state", Key: key, ConsistentRead: true },
    {
      TableName: "eve-yomawari-dev-feed-state",
      Item: { ...saved, revision: { N: "3" } },
      ConditionExpression: "revision = :revision",
      ExpressionAttributeValues: { ":revision": { N: "2" } },
    },
  ]);
});

it("ignores unusable content but not a missing revision, a failed read or a write race", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const send = vi
    .fn()
    .mockResolvedValueOnce({ Item: { ...key, shape: { N: "3" }, revision: { N: "4" } } })
    .mockResolvedValueOnce({ Item: { ...key, shape: { N: "1" } } })
    .mockRejectedValueOnce(new Error("timeout"))
    .mockRejectedValueOnce(
      Object.assign(new Error("stale"), { name: "ConditionalCheckFailedException" }),
    );
  const repo = new DynamoFeedCheckpointRepository("prd", { send });
  await expect(repo.load()).resolves.toEqual({ revision: 4, generation: null, pending: null });
  expect(warn.mock.calls).toEqual([
    ["Unreadable Feed checkpoint ignored (event=feed_checkpoint_ignored)"],
  ]);
  warn.mockRestore();
  await expect(repo.load()).rejects.toThrow();
  await expect(repo.load()).rejects.toThrow("timeout");
  await expect(repo.compareAndSet(2, { revision: 3, generation, pending: null })).resolves.toBe(
    false,
  );
});
