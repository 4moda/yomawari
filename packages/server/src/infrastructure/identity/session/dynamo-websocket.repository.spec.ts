import { describe, expect, it, vi } from "vitest";
import {
  type BatchGetItemCommandOutput,
  type GetItemCommandOutput,
  BatchGetItemCommand,
  GetItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { DynamoWebSocketRepository } from "./dynamo-websocket.repository";
const hash = toSessionId("a".repeat(64)),
  binding = "b".repeat(64),
  id = "abc_1=";
function fixture() {
  const commands: (BatchGetItemCommand | GetItemCommand | TransactWriteItemsCommand)[] = [];
  const send = vi.fn<
    (
      c: BatchGetItemCommand | GetItemCommand | TransactWriteItemsCommand,
    ) => Promise<
      Pick<GetItemCommandOutput, "$metadata" | "Item"> &
        Pick<BatchGetItemCommandOutput, "Responses" | "UnprocessedKeys">
    >
  >((c) => {
    commands.push(c);
    return Promise.resolve({ $metadata: {} });
  });
  const client = { send };
  return { r: new DynamoWebSocketRepository(client, "dev"), send, commands };
}
describe("Phase WS presence", () => {
  it("requests only the exact session fields allowed to the Phase reader", async () => {
    const { r, commands } = fixture();
    expect(await r.session(hash)).toBeNull();
    const read = commands[0];
    expect(read).toBeInstanceOf(GetItemCommand);
    expect((read as GetItemCommand).input).toMatchObject({
      Key: { pk: { S: "SESSION#" + hash }, sk: { S: "SESSION" } },
      ConsistentRead: true,
      ProjectionExpression: "pk, sk, #shape, #body, #ttl, #version",
      ExpressionAttributeNames: {
        "#shape": "shape",
        "#body": "body",
        "#ttl": "ttl",
        "#version": "version",
      },
    });
  });
  it("reads many sessions together, retries what DynamoDB left out, and isolates a broken row", async () => {
    const { r, send, commands } = fixture();
    const table = "eve-yomawari-dev-table";
    const [broken, missing] = [toSessionId("c".repeat(64)), toSessionId("d".repeat(64))];
    const key = (id: string) => ({ pk: { S: "SESSION#" + id }, sk: { S: "SESSION" } });
    const row = (id: string, body: string) => ({
      ...key(id),
      shape: { N: "1" },
      version: { N: "1" },
      ttl: { N: "20" },
      body: { S: body },
    });
    const body = JSON.stringify({
      characterId: 1,
      characterName: "Pilot",
      refreshToken: null,
      scopes: [],
      createdAt: new Date(1000).toISOString(),
      expiresAt: new Date(20_000).toISOString(),
    });
    send
      .mockImplementationOnce((c) => {
        commands.push(c);
        return Promise.resolve({
          $metadata: {},
          Responses: { [table]: [row(broken, "{}")] },
          UnprocessedKeys: { [table]: { Keys: [key(hash)] } },
        });
      })
      .mockImplementationOnce((c) => {
        commands.push(c);
        return Promise.resolve({ $metadata: {}, Responses: { [table]: [row(hash, body)] } });
      });
    const sessionOf = await r.sessions([hash, broken, hash, missing]);
    expect(commands.map((c) => (c as BatchGetItemCommand).input.RequestItems?.[table])).toEqual(
      [[key(hash), key(broken), key(missing)], [key(hash)]].map((Keys) => ({
        Keys,
        ConsistentRead: true,
        ProjectionExpression: "pk, sk, #shape, #body, #ttl, #version",
        ExpressionAttributeNames: {
          "#shape": "shape",
          "#body": "body",
          "#ttl": "ttl",
          "#version": "version",
        },
      })),
    );
    expect(sessionOf(hash)).toMatchObject({ id: hash, expiresAt: new Date(20_000) });
    expect(sessionOf(missing)).toBeNull();
    expect(() => sessionOf(broken)).toThrow();
  });
  it("gives up when DynamoDB keeps leaving keys out", async () => {
    vi.useFakeTimers();
    try {
      const { r, send } = fixture();
      send.mockResolvedValue({
        $metadata: {},
        UnprocessedKeys: { "eve-yomawari-dev-table": { Keys: [{ pk: { S: "SESSION#" + hash } }] } },
      });
      const failed = expect(r.sessions([hash])).rejects.toThrow("Unable to read");
      await vi.runAllTimersAsync();
      await failed;
      expect(send).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });
  it("guards both writes with the live session version in the same transaction", async () => {
    const { r, commands } = fixture();
    await r.connect({ id, session: hash, binding, expiresAt: 20_000, version: 7 }, 1000);
    const c = commands[0];
    expect(c).toBeInstanceOf(TransactWriteItemsCommand);
    const items = (c as TransactWriteItemsCommand).input.TransactItems ?? [];
    expect(items).toHaveLength(3);
    expect(items[0]?.ConditionCheck).toMatchObject({
      TableName: "eve-yomawari-dev-table",
      Key: { pk: { S: "SESSION#" + hash }, sk: { S: "SESSION" } },
      ExpressionAttributeValues: { ":v": { N: "7" }, ":now": { N: "1" } },
    });
    expect(items[1]?.Put?.Item).toMatchObject({
      pk: { S: "WS#CONNECTIONS" },
      sk: { S: id },
      session: { S: hash },
      binding: { S: binding },
      ttl: { N: "20" },
    });
    expect(items[2]?.Put?.Item).toMatchObject({
      pk: { S: "WS#SESSION#" + hash },
      sk: { S: id },
      ttl: { N: "20" },
    });
  });
  it("treats late duplicate disconnect as a no-op; on a live record prunes both matching keys", async () => {
    const { r, send, commands } = fixture();
    await r.disconnect(id);
    expect(commands).toHaveLength(1);
    expect((commands[0] as GetItemCommand).input).toMatchObject({
      ConsistentRead: true,
      Key: { pk: { S: "WS#CONNECTIONS" }, sk: { S: id } },
    });
    send.mockImplementationOnce(() =>
      Promise.resolve({ $metadata: {}, Item: { session: { S: hash }, binding: { S: binding } } }),
    );
    await r.disconnect(id);
    const del = (commands.at(-1) as TransactWriteItemsCommand).input.TransactItems ?? [];
    expect(del[0]?.Delete).toMatchObject({
      ExpressionAttributeValues: { ":s": { S: hash }, ":b": { S: binding } },
    });
    expect(del[1]?.Delete?.Key).toEqual({ pk: { S: "WS#SESSION#" + hash }, sk: { S: id } });
  });
});
