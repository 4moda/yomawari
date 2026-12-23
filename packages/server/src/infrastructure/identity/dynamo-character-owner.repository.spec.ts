import {
  DeleteItemCommand,
  GetItemCommand,
  PutItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { DynamoCharacterOwnerRepository } from "./dynamo-character-owner.repository";

const owner = toOwnerId("character:90000001");
const pk = "CHARACTER_OWNER#character:90000001";
const key = { pk: { S: pk }, sk: { S: "CHARACTER_OWNER" } };

function setup() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  const send = vi.fn((command: GetItemCommand | PutItemCommand | DeleteItemCommand) => {
    if (command instanceof PutItemCommand) {
      const item = command.input.Item ?? {};
      rows.set(item.pk?.S ?? "", item);
      return Promise.resolve({ $metadata: {} });
    }
    const id = command.input.Key?.pk?.S ?? "";
    if (command instanceof GetItemCommand)
      return Promise.resolve({ $metadata: {}, Item: rows.get(id) });
    rows.delete(id);
    return Promise.resolve({ $metadata: {} });
  });
  const store = new DynamoCharacterOwnerRepository({
    tableName: "eve-yomawari-dev-table",
    client: { send },
  });
  return { rows, send, store };
}

describe("DynamoCharacterOwnerRepository", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("round trips, replaces and deletes one item, kept a year after the login's session", async () => {
    const { rows, send, store } = setup();
    expect(await store.get(owner)).toBeNull();
    await store.put(owner, "hash-a");
    await store.put(owner, "hash-b");
    expect([...rows.values()]).toEqual([
      {
        ...key,
        ownerHash: { S: "hash-b" },
        ttl: { N: String(Date.parse("2028-01-22T12:00:00Z") / 1000) },
      },
    ]);
    expect(await store.get(owner)).toBe("hash-b");
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: "eve-yomawari-dev-table",
      Key: key,
      ConsistentRead: true,
    });
    await store.delete(owner);
    expect(rows.size).toBe(0);
  });

  it("rejects a broken item, and hides what the SDK says", async () => {
    const { rows, send, store } = setup();
    const message = "Unable to read or write the cloud character owner.";
    rows.set(pk, key);
    await expect(store.get(owner)).rejects.toThrow(message);
    send.mockRejectedValue(new Error("private"));
    for (const operation of [
      () => store.get(owner),
      () => store.put(owner, "hash-a"),
      () => store.delete(owner),
    ]) {
      await expect(operation()).rejects.toThrow(message);
    }
  });
});
