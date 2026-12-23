import {
  GetItemCommand,
  PutItemCommand,
  DeleteItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import type { TermsAcceptanceRepository } from "../../../application/identity/terms-acceptance-repository.port";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { TermsAcceptance } from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import {
  isOwnedDataExpired,
  ownedDataExpirySeconds,
} from "@yomawari/shared/domain/shared-kernel/owned-data-lifetime.value";
import type { DynamoSettingsConfig } from "../settings/dynamo-settings.repository";

const FAILED = "Unable to read or write the cloud terms acceptance.";
const itemSchema = z.object({
  version: z.object({ S: z.string() }),
  acceptedAt: z.object({ S: z.iso.datetime() }),
});

/** The accepted terms, one item per owner with a TTL of a year. */
export class DynamoTermsAcceptanceRepository implements TermsAcceptanceRepository {
  constructor(private readonly config: Pick<DynamoSettingsConfig, "tableName" | "client">) {}

  async get(ownerId: OwnerId): Promise<TermsAcceptance | null> {
    try {
      const { Item: item } = await this.config.client.send(
        new GetItemCommand({
          TableName: this.config.tableName,
          Key: termsKey(ownerId),
          ConsistentRead: true,
        }),
      );
      if (!item || isOwnedDataExpired(item.ttl?.N, new Date())) return null;
      const { version, acceptedAt } = itemSchema.parse(item);
      return { ownerId, version: version.S, acceptedAt: new Date(acceptedAt.S) };
    } catch {
      throw new Error(FAILED);
    }
  }

  async put({ ownerId, version, acceptedAt }: TermsAcceptance): Promise<void> {
    try {
      await this.config.client.send(
        new PutItemCommand({
          TableName: this.config.tableName,
          Item: {
            ...termsKey(ownerId),
            version: { S: version },
            acceptedAt: { S: acceptedAt.toISOString() },
            ttl: { N: String(ownedDataExpirySeconds(new Date())) },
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
        new DeleteItemCommand({ TableName: this.config.tableName, Key: termsKey(ownerId) }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }
}

export function termsKey(ownerId: OwnerId): Record<string, AttributeValue> {
  return { pk: { S: `TERMS#${ownerId}` }, sk: { S: "TERMS" } };
}
