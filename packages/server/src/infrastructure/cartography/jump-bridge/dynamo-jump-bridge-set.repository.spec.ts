import { DatabaseSync } from "node:sqlite";
import {
  GetItemCommand,
  PutItemCommand,
  DeleteItemCommand,
  type DynamoDBClient,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { afterEach, beforeEach, describe, it, expect, expectTypeOf, vi } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  emptyJumpBridgeSet,
  restoreJumpBridgeSet,
  JUMP_BRIDGES_MAX,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { MemoryJumpBridgeSetRepository } from "./memory-jump-bridge-set.repository";
import { SqliteJumpBridgeSetRepository } from "./sqlite-jump-bridge-set.repository";
import {
  DynamoJumpBridgeSetRepository,
  type JumpBridgeSetDynamoClient,
} from "./dynamo-jump-bridge-set.repository";

const owner = toOwnerId("character:90000001");
const other = toOwnerId("character:90000002");
const table = "eve-yomawari-dev-table";
const failure = /^Unable to read or write cloud jump bridges\.$/;
const pairs = [
  { from: 30004759, to: 30000142 },
  { from: 30000144, to: 30000139 },
];
const key = (id = owner) => ({ pk: { S: `JUMP_BRIDGES#${id}` }, sk: { S: "JUMP_BRIDGES" } });
const rowId = (item: Record<string, AttributeValue> | undefined) =>
  JSON.stringify([item?.pk?.S, item?.sk?.S]);

function setup() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  // A fake, not an expression evaluator. Exact command assertions below are the
  // expression contract; AWS execution/atomicity requires later integration validation.
  const send = vi.fn(async (command: GetItemCommand | PutItemCommand | DeleteItemCommand) => {
    await Promise.resolve();
    if (command instanceof PutItemCommand) {
      const item = command.input.Item;
      if (!item) throw new Error("Missing fake item");
      const old = rows.get(rowId(item));
      if (old && old.shape?.N !== "1") throw new Error("private conditional failure");
      rows.set(rowId(item), structuredClone(item));
      return { $metadata: {} };
    }
    const id = rowId(command.input.Key);
    if (command instanceof GetItemCommand)
      return { $metadata: {}, Item: structuredClone(rows.get(id)) };
    rows.delete(id);
    return { $metadata: {} };
  });
  const repo = new DynamoJumpBridgeSetRepository({
    phase: "dev",
    tableName: table,
    client: { send },
  });
  return { repo, send, rows };
}

describe.each(["memory", "sqlite", "dynamo"] as const)("JumpBridgeSet %s parity", (kind) => {
  it("round trips normalized bridges and success evidence; replaces and deletes by owner", async () => {
    const db = kind === "sqlite" ? new DatabaseSync(":memory:") : undefined;
    const repo = db
      ? new SqliteJumpBridgeSetRepository(db)
      : kind === "memory"
        ? new MemoryJumpBridgeSetRepository()
        : setup().repo;
    try {
      expect(await repo.get(owner)).toBeNull();
      const legacy = restoreJumpBridgeSet(owner, pairs);
      await repo.put(legacy);
      expect(await repo.get(owner)).not.toHaveProperty("lastVerifiedSyncAtMs");
      const set = restoreJumpBridgeSet(owner, pairs, 100);
      await repo.put(set);
      await repo.put(emptyJumpBridgeSet(other));
      expect(await repo.get(owner)).toEqual(set);
      const verifiedZero = restoreJumpBridgeSet(owner, [], 200);
      await repo.put(verifiedZero);
      expect(await repo.get(owner)).toEqual(verifiedZero);
      expect(await repo.get(other)).toEqual(emptyJumpBridgeSet(other));
      const replacement = restoreJumpBridgeSet(owner, [{ from: 30000142, to: 30000144 }]);
      await repo.put(replacement);
      expect(await repo.get(owner)).toEqual(replacement);
      expect(await repo.get(owner)).not.toHaveProperty("lastVerifiedSyncAtMs");
      await repo.delete(owner);
      await repo.delete(owner);
      expect(await repo.get(owner)).toBeNull();
      expect(await repo.get(other)).toEqual(emptyJumpBridgeSet(other));
    } finally {
      db?.close();
    }
  });
});

describe("DynamoJumpBridgeSetRepository", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts the SDK type without constructing a client", () => {
    expectTypeOf<DynamoDBClient>().toExtend<JumpBridgeSetDynamoClient>();
  });

  it("uses strongly consistent owner keys and guarded shape-1 JSON with a TTL of a year", async () => {
    const { repo, send, rows } = setup();
    await repo.get(owner);
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(GetItemCommand);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: table,
      Key: key(),
      ConsistentRead: true,
    });
    const set = restoreJumpBridgeSet(owner, pairs);
    await repo.put(set);
    const item = {
      ...key(),
      shape: { N: "1" },
      body: { S: JSON.stringify({ bridges: set.bridges.map(({ from, to }) => ({ from, to })) }) },
      ttl: { N: String(Date.parse("2027-12-23T12:00:00Z") / 1000) },
    };
    expect(send.mock.calls[1]?.[0]).toBeInstanceOf(PutItemCommand);
    expect(send.mock.calls[1]?.[0].input).toEqual({
      TableName: table,
      Item: item,
      ConditionExpression: "attribute_not_exists(pk) OR #shape = :shape",
      ExpressionAttributeNames: { "#shape": "shape" },
      ExpressionAttributeValues: { ":shape": { N: "1" } },
    });
    expect(rows.get(rowId(key()))).toEqual(item);
    await repo.delete(owner);
    expect(send.mock.calls[2]?.[0]).toBeInstanceOf(DeleteItemCommand);
    expect(send.mock.calls[2]?.[0].input).toEqual({ TableName: table, Key: key() });
  });

  it("treats an expired item that DynamoDB has not deleted yet as unsaved", async () => {
    const { repo, rows } = setup();
    await repo.put(restoreJumpBridgeSet(owner, pairs));
    vi.setSystemTime(new Date("2027-12-23T12:00:00Z"));
    expect(rows.size).toBe(1);
    expect(await repo.get(owner)).toBeNull();
  });

  it.each(["0", "2", "999"])("treats shape %s as unsaved without overwriting it", async (shape) => {
    const { repo, rows } = setup();
    const future = { ...key(), shape: { N: shape }, body: { S: "private unknown document" } };
    rows.set(rowId(key()), future);
    expect(await repo.get(owner)).toBeNull();
    await expect(repo.put(emptyJumpBridgeSet(owner))).rejects.toThrow(failure);
    expect(rows.get(rowId(key()))).toEqual(future);
  });

  it.each([
    { body: { S: "private malformed JSON" } },
    { body: { S: "{}" } },
    { body: { N: "1" } },
    { pk: { S: `JUMP_BRIDGES#${other}` } },
    { sk: { S: "SETTINGS" } },
    { shape: { S: "1" } },
    { shape: { N: "" } },
    { shape: { N: " " } },
    { shape: { N: "-1" } },
    { shape: { N: "1.5" } },
    { shape: { N: "9007199254740992" } },
  ])("sanitizes corrupted rows or cross-namespace responses", async (bad) => {
    const { repo, rows } = setup();
    rows.set(rowId(key()), { ...key(), shape: { N: "1" }, body: { S: '{"bridges":[]}' }, ...bad });
    const result = repo.get(owner);
    await expect(result).rejects.toThrow(failure);
    await expect(result).rejects.not.toHaveProperty("cause");
  });

  it.each([
    [{ from: 30000142, to: 30000142 }],
    [{ from: 30000142, to: 31000001 }],
    [{ from: 30000142, to: 0 }],
    [{ from: 30000142, to: 1.5 }],
    [{ from: 30000142, to: Number.MAX_SAFE_INTEGER + 1 }],
    [
      { from: 30000142, to: 30004759 },
      { from: 30004759, to: 30000142 },
    ],
    Array.from({ length: JUMP_BRIDGES_MAX + 1 }, (_, i) => ({
      from: 30000001 + i,
      to: 30001001 + i,
    })),
  ])("rejects invalid domain pairs on read and write", async (...bridges) => {
    const { repo, rows, send } = setup();
    const invalid = { ownerId: owner, bridges: bridges.map((b) => ({ ...b, kind: "jumpBridge" })) };
    // A deliberately invalid untrusted structural value, despite the compile-time brand.
    await expect(
      repo.put(invalid as unknown as ReturnType<typeof restoreJumpBridgeSet>),
    ).rejects.toThrow(failure);
    expect(send).not.toHaveBeenCalled();
    rows.set(rowId(key()), {
      ...key(),
      shape: { N: "1" },
      body: { S: JSON.stringify({ bridges }) },
    });
    await expect(repo.get(owner)).rejects.toThrow(failure);
  });

  it("fits the largest domain document and UTF-8 owner key within DynamoDB limits", async () => {
    const { repo, rows } = setup();
    const id = toOwnerId("x:" + "界".repeat(677) + "ab"); // 13-byte prefix + 2035-byte owner = 2048.
    const maximum = restoreJumpBridgeSet(
      id,
      Array.from({ length: JUMP_BRIDGES_MAX }, (_, i) => ({
        from: Number.MAX_SAFE_INTEGER - i * 2 - 1,
        to: Number.MAX_SAFE_INTEGER - i * 2,
      })),
    );
    await repo.put(maximum);
    expect(await repo.get(id)).toEqual(maximum);
    const item = rows.get(rowId(key(id)));
    expect(Buffer.byteLength(item?.pk?.S ?? "", "utf8")).toBe(2048);
    // JSON of the full typed item overcounts the string/numeric storage overhead.
    expect(Buffer.byteLength(JSON.stringify(item), "utf8")).toBeLessThan(400 * 1024);
    expect(item?.ttl).toBeUndefined();
  });

  it.each(["invalid", "x:\ud800", "x:" + "界".repeat(678) + "a", "x:\nsecret"])(
    "rejects invalid or oversized owners for every operation without sending",
    async (raw) => {
      const { repo, send } = setup();
      const id = raw as typeof owner;
      for (const operation of [
        () => repo.get(id),
        () => repo.put(emptyJumpBridgeSet(id)),
        () => repo.delete(id),
      ])
        await expect(operation()).rejects.toThrow(failure);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("does not collide with session/settings rows or another owner's bridge set", async () => {
    const { repo, rows } = setup();
    const settings = { pk: { S: `SETTINGS#${owner}` }, sk: { S: "SETTINGS" } };
    const session = { pk: { S: `SESSION#${owner}` }, sk: { S: "SESSION" } };
    rows.set(rowId(settings), settings);
    rows.set(rowId(session), session);
    await repo.put(emptyJumpBridgeSet(other));
    await repo.put(restoreJumpBridgeSet(owner, pairs));
    await repo.delete(owner);
    expect(rows.get(rowId(settings))).toEqual(settings);
    expect(rows.get(rowId(session))).toEqual(session);
    expect(await repo.get(other)).toEqual(emptyJumpBridgeSet(other));
  });

  it("redacts SDK failures for every operation, without a cause", async () => {
    const { repo, send } = setup();
    send.mockRejectedValue(
      new Error(`private bridge body ${owner}`, { cause: "private SDK payload" }),
    );
    for (const operation of [
      () => repo.get(owner),
      () => repo.put(emptyJumpBridgeSet(owner)),
      () => repo.delete(owner),
    ]) {
      const result = operation();
      await expect(result).rejects.toThrow(failure);
      await expect(result).rejects.not.toHaveProperty("cause");
    }
  });

  it.each(["dev", "prd"])("binds every command to the exact %s table", async (phase) => {
    const { send } = setup();
    const repo = new DynamoJumpBridgeSetRepository({
      phase,
      tableName: `eve-yomawari-${phase}-table`,
      client: { send },
    });
    await repo.get(owner);
    await repo.put(emptyJumpBridgeSet(owner));
    await repo.delete(owner);
    expect(send.mock.calls.map(([c]) => c.input.TableName)).toEqual(
      Array<string>(3).fill(`eve-yomawari-${phase}-table`),
    );
  });

  it.each([
    ["dev", "eve-yomawari-prd-table"],
    ["prd", "eve-yomawari-dev-table"],
    ["prod", "eve-yomawari-prod-table"],
    ["dev", "arbitrary"],
  ])("rejects mismatched configuration", (phase, tableName) => {
    const { send } = setup();
    expect(() => new DynamoJumpBridgeSetRepository({ phase, tableName, client: { send } })).toThrow(
      /Phase-matched/,
    );
    expect(send).not.toHaveBeenCalled();
  });
});
