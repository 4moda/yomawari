import {
  DeleteItemCommand,
  GetItemCommand,
  PutItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import { SESSION_LIFETIME_DAYS } from "@yomawari/shared/domain/identity/session.entity";
import { ownedDataExpirySeconds } from "@yomawari/shared/domain/shared-kernel/owned-data-lifetime.value";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { CharacterOwnerRepository } from "../../application/identity/character-owner-repository.port";
import type { DynamoSettingsConfig } from "./settings/dynamo-settings.repository";

const FAILED = "Unable to read or write the cloud character owner.";
const itemSchema = z.object({ ownerHash: z.object({ S: z.string().min(1) }) });

/** The EVE owner hash of the last login, one item per character. */
export class DynamoCharacterOwnerRepository implements CharacterOwnerRepository {
  constructor(private readonly config: Pick<DynamoSettingsConfig, "tableName" | "client">) {}

  /** Also reads an item past its TTL: comparing with it can only delete expired data. */
  async get(ownerId: OwnerId): Promise<string | null> {
    try {
      const { Item: item } = await this.config.client.send(
        new GetItemCommand({
          TableName: this.config.tableName,
          Key: characterOwnerKey(ownerId),
          ConsistentRead: true,
        }),
      );
      return item ? itemSchema.parse(item).ownerHash.S : null;
    } catch {
      throw new Error(FAILED);
    }
  }

  async put(ownerId: OwnerId, ownerHash: string): Promise<void> {
    // The session of this login can save data until it ends; that data then stays for a year.
    const expiry = ownedDataExpirySeconds(new Date()) + SESSION_LIFETIME_DAYS * 24 * 60 * 60;
    try {
      await this.config.client.send(
        new PutItemCommand({
          TableName: this.config.tableName,
          Item: {
            ...characterOwnerKey(ownerId),
            ownerHash: { S: ownerHash },
            ttl: { N: String(expiry) },
          },
        }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }

  async delete(ownerId: OwnerId): Promise<void> {
    try {
      await this.config.client.send(
        new DeleteItemCommand({
          TableName: this.config.tableName,
          Key: characterOwnerKey(ownerId),
        }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }
}

function characterOwnerKey(ownerId: OwnerId): Record<string, AttributeValue> {
  return { pk: { S: `CHARACTER_OWNER#${ownerId}` }, sk: { S: "CHARACTER_OWNER" } };
}
