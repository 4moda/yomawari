import {
  DeleteItemCommand,
  GetItemCommand,
  PutItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type {
  LinkedSession,
  LinkedSessionRepository,
} from "../../../application/identity/linked-session-repository.port";
import type { DynamoSettingsConfig } from "../settings/dynamo-settings.repository";
import { loadLinkedSessions } from "./linked-session.loader";

const FAILED = "Unable to read or write the cloud session's added characters.";

/** Added characters, one item per main session, dropped by TTL after that session expires. */
export class DynamoLinkedSessionRepository implements LinkedSessionRepository {
  constructor(private readonly config: Pick<DynamoSettingsConfig, "tableName" | "client">) {}

  async get(mainId: SessionId): Promise<readonly LinkedSession[]> {
    try {
      const { Item: item } = await this.config.client.send(
        new GetItemCommand({
          TableName: this.config.tableName,
          Key: linkedKey(mainId),
          ConsistentRead: true,
        }),
      );
      return item === undefined ? [] : loadLinkedSessions(item.body?.S ?? "");
    } catch {
      throw new Error(FAILED);
    }
  }

  async put(mainId: SessionId, linked: readonly LinkedSession[], expiresAt: Date): Promise<void> {
    try {
      await this.config.client.send(
        new PutItemCommand({
          TableName: this.config.tableName,
          Item: {
            ...linkedKey(mainId),
            body: { S: JSON.stringify(linked) },
            ttl: { N: String(Math.ceil(expiresAt.getTime() / 1000)) },
          },
        }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }

  async delete(mainId: SessionId): Promise<void> {
    try {
      await this.config.client.send(
        new DeleteItemCommand({ TableName: this.config.tableName, Key: linkedKey(mainId) }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }
}

function linkedKey(mainId: SessionId): Record<string, AttributeValue> {
  return { pk: { S: `SESSION#${mainId}` }, sk: { S: "LINKED" } };
}
