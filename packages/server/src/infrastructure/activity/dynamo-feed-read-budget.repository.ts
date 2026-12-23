import {
  GetItemCommand,
  PutItemCommand,
  type GetItemCommandOutput,
  type PutItemCommandOutput,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import type {
  FeedReadBudget,
  FeedReadBudgetState,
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
// Not strict: rows written by earlier versions also hold `hour` and `pendingUntilMs`, which are dropped.
const stateSchema = z.object({
  lastRequestMs: ms,
  sequenceAskedMs: ms,
  blockedUntilMs: ms,
  missesMs: z.array(ms).max(FEED_MISSES_PER_MINUTE),
});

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

  async load(): Promise<FeedReadBudgetState | null> {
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
    return state;
  }

  async save(state: FeedReadBudgetState): Promise<void> {
    await this.client.send(
      new PutItemCommand({
        TableName: this.tableName,
        Item: {
          ...KEY,
          shape: { N: "1" },
          body: { S: JSON.stringify(stateSchema.parse(state)) },
        },
      }),
      { abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
  }
}
