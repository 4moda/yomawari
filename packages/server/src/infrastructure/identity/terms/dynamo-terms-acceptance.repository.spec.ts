import {
  DeleteItemCommand,
  GetItemCommand,
  PutItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { DynamoTermsAcceptanceRepository } from "./dynamo-terms-acceptance.repository";

const owner = toOwnerId("character:90000001");
const accepted = { ownerId: owner, version: "2026-01-01", acceptedAt: new Date("2026-01-02") };
const key = { pk: { S: "TERMS#character:90000001" }, sk: { S: "TERMS" } };

function setup() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  const send = vi.fn((command: GetItemCommand | PutItemCommand | DeleteItemCommand) => {
    if (command instanceof PutItemCommand) {
      const item = command.input.Item ?? {};
      rows.set(item.pk?.S ?? "", item);
      return Promise.resolve({ $metadata: {} });
    }
    const pk = command.input.Key?.pk?.S ?? "";
    if (command instanceof GetItemCommand)
      return Promise.resolve({ $metadata: {}, Item: rows.get(pk) });
    rows.delete(pk);
    return Promise.resolve({ $metadata: {} });
  });
  const store = new DynamoTermsAcceptanceRepository({
    tableName: "eve-yomawari-dev-table",
    client: { send },
  });
  return { rows, send, store };
}

describe("DynamoTermsAcceptanceRepository", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("round trips and deletes one item, which expires after a year", async () => {
    const { rows, send, store } = setup();
    expect(await store.get(owner)).toBeNull();
    await store.put(accepted);
    expect([...rows.values()]).toEqual([
      {
        ...key,
        version: { S: "2026-01-01" },
        acceptedAt: { S: "2026-01-02T00:00:00.000Z" },
        ttl: { N: String(Date.parse("2027-12-23T12:00:00Z") / 1000) },
      },
    ]);
    expect(await store.get(owner)).toEqual(accepted);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: "eve-yomawari-dev-table",
      Key: key,
      ConsistentRead: true,
    });
    vi.setSystemTime(new Date("2027-12-23T12:00:00Z"));
    expect(await store.get(owner)).toBeNull();
    await store.delete(owner);
    expect(rows.size).toBe(0);
  });

  it("rejects a broken item, and hides what the SDK says", async () => {
    const { rows, send, store } = setup();
    const message = "Unable to read or write the cloud terms acceptance.";
    rows.set("TERMS#character:90000001", key);
    await expect(store.get(owner)).rejects.toThrow(message);
    send.mockRejectedValue(new Error("private"));
    for (const operation of [
      () => store.get(owner),
      () => store.put(accepted),
      () => store.delete(owner),
    ]) {
      await expect(operation()).rejects.toThrow(message);
    }
  });
});
