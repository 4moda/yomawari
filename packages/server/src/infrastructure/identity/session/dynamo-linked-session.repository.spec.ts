import {
  DeleteItemCommand,
  GetItemCommand,
  PutItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expect, it, vi } from "vitest";
import { DynamoLinkedSessionRepository } from "./dynamo-linked-session.repository";

const main = toSessionId("main");
const link = {
  sessionId: toSessionId("second"),
  characterId: toCharacterId(90000002),
  characterName: "Second Pilot",
};
const ends = new Date("2027-01-06T12:00:00Z");
const key = { pk: { S: "SESSION#main" }, sk: { S: "LINKED" } };

function setup() {
  let row: Record<string, AttributeValue> | undefined;
  const send = vi.fn((command: GetItemCommand | PutItemCommand | DeleteItemCommand) => {
    if (command instanceof PutItemCommand) row = command.input.Item;
    else if (command instanceof DeleteItemCommand) row = undefined;
    else return Promise.resolve({ $metadata: {}, ...(row === undefined ? {} : { Item: row }) });
    return Promise.resolve({ $metadata: {} });
  });
  const store = new DynamoLinkedSessionRepository({
    tableName: "eve-yomawari-dev-table",
    client: { send },
  });
  return { send, store, row: () => row, setRow: (next: typeof row) => (row = next) };
}

describe("DynamoLinkedSessionRepository", () => {
  it("round trips and deletes one item next to the session, which expires with it", async () => {
    const { row, send, store } = setup();
    expect(await store.get(main)).toEqual([]);
    await store.put(main, [link], ends);
    expect(row()).toEqual({
      ...key,
      body: { S: JSON.stringify([link]) },
      ttl: { N: String(ends.getTime() / 1000) },
    });
    expect(await store.get(main)).toEqual([link]);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: "eve-yomawari-dev-table",
      Key: key,
      ConsistentRead: true,
    });
    await store.delete(main);
    expect(row()).toBeUndefined();
  });

  it("rejects a broken item, and hides what the SDK says", async () => {
    const { send, setRow, store } = setup();
    const message = "Unable to read or write the cloud session's added characters.";
    setRow(key);
    await expect(store.get(main)).rejects.toThrow(message);
    send.mockRejectedValue(new Error("private"));
    for (const operation of [
      () => store.get(main),
      () => store.put(main, [link], ends),
      () => store.delete(main),
    ]) {
      await expect(operation()).rejects.toThrow(message);
    }
  });
});
