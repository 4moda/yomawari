import {
  UpdateItemCommand,
  type AttributeValue,
  type UpdateItemCommandOutput,
} from "@aws-sdk/client-dynamodb";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { OwnedDataLifetime } from "../../application/identity/owned-data-lifetime.port";
import { ownedDataExpirySeconds } from "@yomawari/shared/domain/shared-kernel/owned-data-lifetime.value";

export interface OwnedDataLifetimeConfig {
  readonly tableName: string;
  /** The key of each kind of item kept by OwnerId; they belong to several contexts. */
  readonly keys: readonly ((ownerId: OwnerId) => Record<string, AttributeValue>)[];
  readonly client: { send(command: UpdateItemCommand): Promise<UpdateItemCommandOutput> };
}

/** Moves the TTL of each item kept by OwnerId without rewriting what it holds. */
export class DynamoOwnedDataLifetime implements OwnedDataLifetime {
  constructor(private readonly config: OwnedDataLifetimeConfig) {}

  async extend(ownerId: OwnerId): Promise<void> {
    await Promise.all(this.config.keys.map((keyOf) => this.extendItem(keyOf(ownerId))));
  }

  private async extendItem(key: Record<string, AttributeValue>): Promise<void> {
    try {
      await this.config.client.send(
        new UpdateItemCommand({
          TableName: this.config.tableName,
          Key: key,
          UpdateExpression: "SET #ttl = :ttl",
          // An update would create a missing item, and bring back an expired one.
          ConditionExpression:
            "attribute_exists(pk) AND (attribute_not_exists(#ttl) OR #ttl > :now)",
          ExpressionAttributeNames: { "#ttl": "ttl" },
          ExpressionAttributeValues: {
            ":ttl": { N: String(ownedDataExpirySeconds(new Date())) },
            ":now": { N: String(Math.floor(Date.now() / 1000)) },
          },
        }),
      );
    } catch (error) {
      if (error instanceof Error && error.name === "ConditionalCheckFailedException") return;
      // The cause is left out: it can hold the owner's id.
      // eslint-disable-next-line preserve-caught-error
      throw new Error("Unable to extend the owner's cloud data.");
    }
  }
}
