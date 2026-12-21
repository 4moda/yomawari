import { describe, expect, it, vi } from "vitest";
import {
  type GetItemCommandOutput,
  GetItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { DynamoWebSocketRepository } from "./dynamo-websocket.repository";
const hash = toSessionId("a".repeat(64)),
  binding = "b".repeat(64),
  id = "abc_1=";
function fixture() {
  const commands: (GetItemCommand | TransactWriteItemsCommand)[] = [];
  const send = vi.fn<
    (
      c: GetItemCommand | TransactWriteItemsCommand,
    ) => Promise<Pick<GetItemCommandOutput, "$metadata" | "Item">>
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
