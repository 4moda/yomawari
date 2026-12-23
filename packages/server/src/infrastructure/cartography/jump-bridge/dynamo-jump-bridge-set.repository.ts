import {
  GetItemCommand,
  PutItemCommand,
  DeleteItemCommand,
  type GetItemCommandOutput,
  type PutItemCommandOutput,
  type DeleteItemCommandOutput,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import { toOwnerId, type OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  JUMP_BRIDGES_MAX,
  restoreJumpBridgeSet,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import {
  isOwnedDataExpired,
  ownedDataExpirySeconds,
} from "@yomawari/shared/domain/shared-kernel/owned-data-lifetime.value";
import type { JumpBridgeSetRepository } from "../../../application/cartography/jump-bridge-set-repository.port";

export interface JumpBridgeSetDynamoClient {
  send(command: GetItemCommand): Promise<GetItemCommandOutput>;
  send(command: PutItemCommand): Promise<PutItemCommandOutput>;
  send(command: DeleteItemCommand): Promise<DeleteItemCommandOutput>;
}

export interface DynamoJumpBridgeSetConfig {
  readonly phase: string;
  readonly tableName: string;
  readonly client: JumpBridgeSetDynamoClient;
}

const FAILED = "Unable to read or write cloud jump bridges.";
const PREFIX = "JUMP_BRIDGES#";
const SORT_KEY = "JUMP_BRIDGES";
// Optional provenance is backwards compatible with legacy shape-1 documents.
const bodySchema = z.object({
  lastVerifiedSyncAtMs: z.number().optional(),
  bridges: z.array(z.object({ from: z.number(), to: z.number() })).max(JUMP_BRIDGES_MAX),
});

/**
 * One document per owner (ADR 0009) with a TTL of a year, with no runtime/client defaults.
 * Body is a JSON string, not a nested DynamoDB document. The domain caps it at 200
 * pairs of positive safe integers: with a <= 2048-byte key, the entire item stays
 * well below DynamoDB's 400 KiB limit without imposing a new application limit.
 */
export class DynamoJumpBridgeSetRepository implements JumpBridgeSetRepository {
  private readonly table: string;
  private readonly client: JumpBridgeSetDynamoClient;

  constructor(config: DynamoJumpBridgeSetConfig) {
    if (
      (config.phase !== "dev" && config.phase !== "prd") ||
      config.tableName !== `eve-yomawari-${config.phase}-table`
    )
      throw new Error("A Phase-matched jump bridge table is required.");
    this.table = config.tableName;
    this.client = config.client;
  }

  async get(ownerId: OwnerId): Promise<JumpBridgeSet | null> {
    try {
      const key = bridgeKey(ownerId);
      const { Item: item } = await this.client.send(
        new GetItemCommand({ TableName: this.table, Key: key, ConsistentRead: true }),
      );
      if (!item || isOwnedDataExpired(item.ttl?.N, new Date())) return null;
      if (item.pk?.S !== key.pk?.S || item.sk?.S !== SORT_KEY) throw new Error(FAILED);
      const shape = Number(item.shape?.N);
      if (!item.shape?.N?.trim() || !Number.isSafeInteger(shape) || shape < 0)
        throw new Error(FAILED);
      if (shape !== 1) return null;
      if (item.body?.S === undefined) throw new Error(FAILED);
      const body = bodySchema.parse(JSON.parse(item.body.S));
      return restoreJumpBridgeSet(ownerId, body.bridges, body.lastVerifiedSyncAtMs);
    } catch {
      throw new Error(FAILED);
    }
  }

  async put(set: JumpBridgeSet): Promise<void> {
    try {
      const key = bridgeKey(set.ownerId);
      const body = bodySchema.parse(set);
      const validated = restoreJumpBridgeSet(set.ownerId, body.bridges, body.lastVerifiedSyncAtMs);
      const stored = {
        lastVerifiedSyncAtMs: validated.lastVerifiedSyncAtMs,
        bridges: validated.bridges.map(({ from, to }) => ({ from, to })),
      };
      await this.client.send(
        new PutItemCommand({
          TableName: this.table,
          Item: {
            ...key,
            shape: { N: "1" },
            body: { S: JSON.stringify(stored) },
            ttl: { N: String(ownedDataExpirySeconds(new Date())) },
          },
          ConditionExpression: "attribute_not_exists(pk) OR #shape = :shape",
          ExpressionAttributeNames: { "#shape": "shape" },
          ExpressionAttributeValues: { ":shape": { N: "1" } },
        }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }

  async delete(ownerId: OwnerId): Promise<void> {
    try {
      await this.client.send(
        new DeleteItemCommand({ TableName: this.table, Key: bridgeKey(ownerId) }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }
}

export function bridgeKey(ownerId: OwnerId): Record<string, AttributeValue> {
  if (typeof ownerId !== "string") throw new Error(FAILED);
  toOwnerId(ownerId);
  // Reject ill-formed UTF-16 rather than alias different owners through replacement.
  if (Buffer.from(ownerId, "utf8").toString("utf8") !== ownerId) throw new Error(FAILED);
  const pk = `${PREFIX}${ownerId}`;
  if (Buffer.byteLength(pk, "utf8") > 2048) throw new Error(FAILED);
  return { pk: { S: pk }, sk: { S: SORT_KEY } };
}
