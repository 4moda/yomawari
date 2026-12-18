import { DatabaseSync } from "node:sqlite";
import {
  GetItemCommand,
  TransactWriteItemsCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { afterEach, describe, expect, it } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { AccountRepository } from "../../../application/identity/account-repository.port";
import { DynamoAccountRepository } from "./dynamo-account.repository";
import { MemoryAccountRepository } from "./memory-account.repository";
import { SqliteAccountRepository } from "./sqlite-account.repository";

const a = toAccountId("account-a");
const b = toAccountId("account-b");
const missing = toAccountId("missing");
const one = toCharacterId(1);
const two = toCharacterId(2);
const three = toCharacterId(3);
const four = toCharacterId(4);
const handles: DatabaseSync[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

class DynamoFake {
  private readonly rows = new Map<string, Record<string, AttributeValue>>();

  send(command: GetItemCommand | TransactWriteItemsCommand) {
    if (command instanceof GetItemCommand) {
      expect(command.input.TableName).toBe("eve-yomawari-dev-table");
      expect(command.input.ConsistentRead).toBe(true);
      const row = this.rows.get(key(command.input.Key));
      return Promise.resolve({ $metadata: {}, ...(row ? { Item: row } : {}) });
    }
    const writes = command.input.TransactItems ?? [];
    expect(writes).toHaveLength(2);
    for (const { Put: put } of writes) {
      if (!put) throw new Error("Expected a conditional Put");
      expect(put.TableName).toBe("eve-yomawari-dev-table");
      const existing = this.rows.get(key(put.Item));
      if (put.ConditionExpression === "attribute_not_exists(pk)" && !existing) continue;
      if (
        put.ConditionExpression === "#shape = :shape AND #body = :previous" &&
        existing?.shape?.N === put.ExpressionAttributeValues?.[":shape"]?.N &&
        existing?.body?.S === put.ExpressionAttributeValues?.[":previous"]?.S
      )
        continue;
      return Promise.reject(
        Object.assign(new Error("Condition did not match"), {
          name: "TransactionCanceledException",
        }),
      );
    }
    for (const { Put: put } of writes) {
      if (!put?.Item) throw new Error("Expected a conditional Put item");
      this.rows.set(key(put.Item), put.Item);
    }
    return Promise.resolve({ $metadata: {} });
  }
}

function key(row: Record<string, AttributeValue> | undefined): string {
  return JSON.stringify([row?.pk?.S, row?.sk?.S]);
}

const implementations: readonly [string, () => AccountRepository][] = [
  ["memory", () => new MemoryAccountRepository()],
  [
    "SQLite",
    () => {
      const db = new DatabaseSync(":memory:");
      handles.push(db);
      return new SqliteAccountRepository(db);
    },
  ],
  [
    "DynamoDB contract",
    () =>
      new DynamoAccountRepository({
        phase: "dev",
        tableName: "eve-yomawari-dev-table",
        client: new DynamoFake(),
      }),
  ],
];

describe.each(implementations)("%s account membership", (_name, open) => {
  it("creates and links distinct verified members without allowing a transfer", async () => {
    const store = open();
    expect(await store.get(a)).toBeNull();
    expect(await store.accountOf(one)).toBeNull();
    expect(await store.link(missing, one)).toBe("accountMissing");
    expect(await store.create(a, one)).toBe("created");
    expect(await store.create(a, one)).toBe("alreadyLinked");
    expect(await store.create(a, two)).toBe("accountExists");
    expect(await store.accountOf(two)).toBeNull();
    expect(await store.create(b, one)).toBe("characterClaimed");
    expect(await store.get(b)).toBeNull();
    expect(await store.create(b, two)).toBe("created");
    expect(await store.link(a, two)).toBe("characterClaimed");
    expect(await store.link(a, three)).toBe("linked");
    expect(await store.link(a, three)).toBe("alreadyLinked");
    expect(await store.accountOf(three)).toBe(a);
    const account = await store.get(a);
    expect(account?.characterIds).toEqual([one, three]);
    expect(Object.isFrozen(account)).toBe(true);
    expect(Object.isFrozen(account?.characterIds)).toBe(true);
    expect((await store.get(b))?.characterIds).toEqual([two]);
  });

  it("keeps one owner on competing claims without losing unrelated roster additions", async () => {
    const store = open();
    await store.create(a, one);
    await store.create(b, two);
    const [first, second] = await Promise.all([store.link(a, three), store.link(b, three)]);
    expect([first, second].sort()).toEqual(["characterClaimed", "linked"]);
    expect(await store.accountOf(three)).toBe(first === "linked" ? a : b);
    const [x, y] = await Promise.all([store.link(a, four), store.link(a, toCharacterId(5))]);
    expect([x, y]).toEqual(["linked", "linked"]);
    expect((await store.get(a))?.characterIds).toEqual(expect.arrayContaining([one, four, 5]));
  });
});

it("rolls back SQLite account creation when its claim cannot be stored", async () => {
  const db = new DatabaseSync(":memory:");
  handles.push(db);
  const store = new SqliteAccountRepository(db);
  db.exec(`CREATE TRIGGER fail_claim BEFORE INSERT ON account_character_claims
    BEGIN SELECT RAISE(ABORT, 'failed test claim'); END;`);
  await expect(store.create(a, one)).rejects.toThrow("failed test claim");
  expect(await store.get(a)).toBeNull();
  expect(await store.accountOf(one)).toBeNull();
});

it("does not expose cloud error causes or allow a cross-Phase table", async () => {
  const client = {
    send(): Promise<never> {
      return Promise.reject(new Error("private diagnostic"));
    },
  };
  expect(
    () =>
      new DynamoAccountRepository({ phase: "prd", tableName: "eve-yomawari-dev-table", client }),
  ).toThrow("Phase-matched");
  const store = new DynamoAccountRepository({
    phase: "dev",
    tableName: "eve-yomawari-dev-table",
    client,
  });
  await expect(store.create(a, one)).rejects.toThrow(
    /^Unable to store or read account membership\.$/,
  );
});
