import {
  type BatchGetItemCommand,
  type BatchGetItemCommandOutput,
  type GetItemCommandOutput,
  type TransactWriteItemsCommandOutput,
  GetItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import { readConnectionSession, readConnectionSessions } from "./dynamo-session.repository";

const presence = (id: string) => ({ pk: { S: "WS#CONNECTIONS" }, sk: { S: id } });
const forSession = (hash: string, id: string) => ({
  pk: { S: `WS#SESSION#${hash}` },
  sk: { S: id },
});
export interface ConnectionRecord {
  readonly id: string;
  readonly session: SessionId;
  readonly binding: string;
  readonly expiresAt: number;
  readonly version: number;
}

/** Phase-local presence + a session index for logout, committed/deleted atomically. */
export class DynamoWebSocketRepository {
  private readonly table: string;
  constructor(
    private readonly client: {
      send(command: GetItemCommand): Promise<GetItemCommandOutput>;
      send(command: BatchGetItemCommand): Promise<BatchGetItemCommandOutput>;
      send(command: TransactWriteItemsCommand): Promise<TransactWriteItemsCommandOutput>;
    },
    phase: "dev" | "prd",
  ) {
    this.table = `eve-yomawari-${phase}-table`;
  }
  session(id: SessionId) {
    return readConnectionSession(this.client, this.table, id);
  }
  sessions(ids: readonly SessionId[]) {
    return readConnectionSessions(this.client, this.table, ids);
  }
  async connect(record: ConnectionRecord, now: number): Promise<void> {
    const { id, session, binding, expiresAt, version } = record;
    const ttl = { N: String(Math.ceil(expiresAt / 1000)) };
    const TableName = this.table;
    await this.client.send(
      new TransactWriteItemsCommand({
        TransactItems: [
          {
            ConditionCheck: {
              TableName,
              Key: { pk: { S: `SESSION#${session}` }, sk: { S: "SESSION" } },
              ConditionExpression: "#v = :v AND #ttl > :now",
              ExpressionAttributeNames: { "#v": "version", "#ttl": "ttl" },
              ExpressionAttributeValues: {
                ":v": { N: String(version) },
                ":now": { N: String(Math.floor(now / 1000)) },
              },
            },
          },
          {
            Put: {
              TableName,
              Item: {
                ...presence(id),
                session: { S: session },
                binding: { S: binding },
                expiresAt: { N: String(expiresAt) },
                ttl,
              },
              ConditionExpression: "attribute_not_exists(pk)",
            },
          },
          {
            Put: {
              TableName,
              Item: { ...forSession(session, id), ttl },
              ConditionExpression: "attribute_not_exists(pk)",
            },
          },
        ],
      }),
    );
  }
  async disconnect(id: string): Promise<void> {
    const TableName = this.table;
    const { Item } = await this.client.send(
      new GetItemCommand({
        TableName,
        Key: presence(id),
        ConsistentRead: true,
        ProjectionExpression: "#s, #b",
        ExpressionAttributeNames: { "#s": "session", "#b": "binding" },
      }),
    );
    if (!Item) return;
    const hash = Item.session?.S;
    if (!hash || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid connection record.");
    const binding = Item.binding?.S;
    if (!binding || !/^[a-f0-9]{64}$/.test(binding)) throw new Error("Invalid connection record.");
    await this.prune(id, hash, binding);
  }
  /** Remove only the record that the fanout reader actually inspected. */
  async prune(id: string, hash: string, binding: string): Promise<void> {
    const TableName = this.table;
    await this.client.send(
      new TransactWriteItemsCommand({
        TransactItems: [
          {
            Delete: {
              TableName,
              Key: presence(id),
              ConditionExpression: "attribute_not_exists(pk) OR (#s = :s AND #b = :b)",
              ExpressionAttributeNames: { "#s": "session", "#b": "binding" },
              ExpressionAttributeValues: { ":s": { S: hash }, ":b": { S: binding } },
            },
          },
          { Delete: { TableName, Key: forSession(hash, id) } },
        ],
      }),
    );
  }
}
