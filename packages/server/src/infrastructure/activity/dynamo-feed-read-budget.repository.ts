import {
  GetItemCommand,
  PutItemCommand,
  type GetItemCommandOutput,
  type PutItemCommandOutput,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import type {
  FeedReadBudget,
  VersionedFeedReadBudget,
} from "../../application/activity/feed-read-budget.port";
import { FEED_MISSES_PER_MINUTE } from "../../application/activity/run-killmail-feed.usecase";

export interface FeedReadBudgetDynamoClient {
  send(
    command: GetItemCommand,
    options: { abortSignal: AbortSignal },
  ): Promise<GetItemCommandOutput>;
  send(
    command: PutItemCommand,
    options: { abortSignal: AbortSignal },
  ): Promise<PutItemCommandOutput>;
}

const REQUEST_TIMEOUT_MS = 1_000;
const KEY = { pk: { S: "FEED#READ_BUDGET" } };
const ms = z.number().int().nonnegative();
const stateSchema = z.strictObject({
  lastRequestMs: ms,
  sequenceAskedMs: ms,
  blockedUntilMs: ms,
  pendingUntilMs: ms,
  missesMs: z.array(ms).max(FEED_MISSES_PER_MINUTE),
  hour: z
    .strictObject({
      startMs: ms.refine((value) => value % 3_600_000 === 0),
      misses: z.number().int().min(0).max(49),
      sequenceRequests: z.number().int().min(0).max(9),
    })
    .optional(),
});
const revisionSchema = z.uuidv4();

/** Only bounded rate metadata lives in this row, never history or an event body. */
export class DynamoFeedReadBudgetRepository implements FeedReadBudget {
  private readonly tableName: string;

  constructor(
    phase: string,
    private readonly client: FeedReadBudgetDynamoClient,
  ) {
    if (phase !== "dev" && phase !== "prd") throw new Error("Invalid Feed Phase.");
    this.tableName = `eve-yomawari-${phase}-feed-state`;
  }

  async load(): Promise<VersionedFeedReadBudget | null> {
    const { Item: item } = await this.client.send(
      new GetItemCommand({ TableName: this.tableName, Key: KEY, ConsistentRead: true }),
      { abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
    if (item === undefined) return null;
    const body = item.body?.S;
    if (item.pk?.S !== KEY.pk.S || item.shape?.N !== "1" || body === undefined || body.length > 512)
      throw new Error("Invalid persisted Feed request budget.");
    const state = stateSchema.parse(JSON.parse(body));
    if (state.missesMs.some((ms, index) => ms < (state.missesMs[index - 1] ?? 0)))
      throw new Error("Invalid stored Feed miss order.");
    return { revision: revisionSchema.parse(item.revision?.S), state };
  }

  async compareAndSet(
    expectedRevision: string | null,
    replacement: VersionedFeedReadBudget,
  ): Promise<boolean> {
    try {
      await this.client.send(
        new PutItemCommand({
          TableName: this.tableName,
          Item: {
            ...KEY,
            shape: { N: "1" },
            revision: { S: revisionSchema.parse(replacement.revision) },
            body: { S: JSON.stringify(stateSchema.parse(replacement.state)) },
          },
          ...(expectedRevision === null
            ? { ConditionExpression: "attribute_not_exists(pk)" }
            : {
                ConditionExpression: "revision = :revision",
                ExpressionAttributeValues: { ":revision": { S: expectedRevision } },
              }),
        }),
        { abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
      throw error;
    }
  }
}
