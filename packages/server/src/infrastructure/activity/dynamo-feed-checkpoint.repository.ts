import { log } from "../../utils/logger";
import { GetItemCommand, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import {
  MAX_FEED_HISTORY_FILES,
  type FeedCheckpoint,
  type FeedCheckpointStore,
} from "../../application/activity/feed-publication.port";
import type { FeedReadBudgetDynamoClient } from "./dynamo-feed-read-budget.repository";

const key = { pk: { S: "FEED#CHECKPOINT" } };
const historyFileCount = z.number().int().min(0).max(MAX_FEED_HISTORY_FILES);
const revision = z.number().int().positive();
const body = z.strictObject({
  generation: z.uuidv4().nullable(),
  pending: z
    .strictObject({
      id: z.uuidv4(),
      historyFiles: historyFileCount,
      latest: z.boolean(),
      notification: z.boolean(),
      historyWritten: historyFileCount,
      latestWritten: z.boolean(),
    })
    .refine(
      (pending) =>
        pending.historyWritten <= pending.historyFiles &&
        (!pending.latestWritten ||
          (pending.latest && pending.historyWritten === pending.historyFiles)) &&
        (pending.latest || (pending.historyFiles === 0 && !pending.notification)),
      "Invalid publication progress",
    )
    .nullable(),
});

const timeout = () => ({ abortSignal: AbortSignal.timeout(1_000) });

export class DynamoFeedCheckpointRepository implements FeedCheckpointStore {
  private readonly table: string;

  constructor(
    phase: string,
    private readonly client: FeedReadBudgetDynamoClient,
  ) {
    if (phase !== "dev" && phase !== "prd") throw new Error("Invalid Feed Phase.");
    this.table = `eve-yomawari-${phase}-feed-state`;
  }

  /** A row whose content cannot be used counts as no generation, but keeps its revision. */
  async load(): Promise<FeedCheckpoint | null> {
    const { Item } = await this.client.send(
      new GetItemCommand({ TableName: this.table, Key: key, ConsistentRead: true }),
      timeout(),
    );
    if (!Item) return null;
    // Without the revision nothing can be replaced safely, so that stays an error.
    const current = revision.parse(Number(Item.revision?.N));
    try {
      if (Item.shape?.N !== "1") throw new Error("Unknown Feed checkpoint shape.");
      return { ...body.parse(JSON.parse(Item.body?.S ?? "")), revision: current };
    } catch {
      log.warn({ event: "feed_checkpoint_ignored" });
      return { generation: null, pending: null, revision: current };
    }
  }

  async compareAndSet(expected: number | null, replacement: FeedCheckpoint): Promise<boolean> {
    const { revision: next, ...payload } = replacement;
    try {
      await this.client.send(
        new PutItemCommand({
          TableName: this.table,
          Item: {
            ...key,
            revision: { N: String(revision.parse(next)) },
            shape: { N: "1" },
            body: { S: JSON.stringify(body.parse(payload)) },
          },
          ...(expected === null
            ? { ConditionExpression: "attribute_not_exists(pk)" }
            : {
                ConditionExpression: "revision = :revision",
                ExpressionAttributeValues: { ":revision": { N: String(revision.parse(expected)) } },
              }),
        }),
        timeout(),
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
      throw error;
    }
  }
}
