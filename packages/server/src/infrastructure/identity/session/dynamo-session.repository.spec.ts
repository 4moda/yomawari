import {
  GetItemCommand,
  UpdateItemCommand,
  DeleteItemCommand,
  type DynamoDBClient,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { describe, it, expect, expectTypeOf, vi } from "vitest";
import { createSession, toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { DynamoSessionRepository, type SessionDynamoClient } from "./dynamo-session.repository";

const session = createSession({
  id: toSessionId("hash"),
  characterId: toCharacterId(90000001),
  characterName: "Pilot",
  refreshToken: "private-token",
  scopes: [],
  createdAt: new Date("2026-01-01"),
  expiresAt: new Date("2026-02-01T00:00:00.123Z"),
});
function setup() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  const send = vi.fn(async (command: GetItemCommand | UpdateItemCommand | DeleteItemCommand) => {
    await Promise.resolve();
    const key = command.input.Key?.pk?.S ?? "";
    if (command instanceof GetItemCommand) return { $metadata: {}, Item: rows.get(key) };
    if (command instanceof DeleteItemCommand) {
      rows.delete(key);
      return { $metadata: {} };
    }
    const old = rows.get(key);
    const v = command.input.ExpressionAttributeValues ?? {};
    const expected = v[":expected"]?.N;
    if (
      (expected !== undefined && (!old || old.version?.N !== expected || old.shape?.N !== "1")) ||
      (expected === undefined && old && old.shape?.N !== "1")
    ) {
      const error = new Error("private-provider-error");
      error.name = "ConditionalCheckFailedException";
      throw error;
    }
    rows.set(key, {
      ...command.input.Key,
      shape: required(v[":shape"]),
      body: required(v[":body"]),
      ttl: required(v[":ttl"]),
      version: { N: String(Number(old?.version?.N ?? 0) + 1) },
    });
    return { $metadata: {} };
  });
  const protector = {
    protect: vi.fn(() => Promise.resolve("kms:v1:cipher")),
    unprotect: vi.fn(() => Promise.resolve("private-token")),
  };
  const repo = new DynamoSessionRepository({
    phase: "dev",
    tableName: "eve-yomawari-dev-table",
    client: { send },
    protector,
  });
  return { repo, send, rows, protector };
}
describe("DynamoSessionRepository", () => {
  it("accepts the real SDK client without instantiating it", () => {
    expectTypeOf<DynamoDBClient>().toExtend<SessionDynamoClient>();
  });
  it("round trips with protected data, exact table/key, strong reads and seconds TTL", async () => {
    const { repo, rows, send } = setup();
    expect(await repo.get(session.id)).toBeNull();
    await repo.put(session);
    expect(await repo.getVersioned(session.id)).toEqual({ session, version: 1 });
    const row = required(rows.get("SESSION#hash"));
    expect(row.sk).toEqual({ S: "SESSION" });
    expect(row.ttl).toEqual({ N: "1769904001" });
    expect(JSON.stringify(row)).not.toContain("private-token");
    expect(send.mock.calls.every(([c]) => c.input.TableName === "eve-yomawari-dev-table")).toBe(
      true,
    );
    expect(
      send.mock.calls
        .filter(([c]) => c instanceof GetItemCommand)
        .every(([c]) => c instanceof GetItemCommand && c.input.ConsistentRead),
    ).toBe(true);
    const update = send.mock.calls.map(([c]) => c).find((c) => c instanceof UpdateItemCommand);
    if (!(update instanceof UpdateItemCommand)) throw new Error("Missing update");
    expect(update.input.UpdateExpression).toContain("if_not_exists(#version, :zero) + :one");
    expect(update.input.ConditionExpression).toContain("#shape = :shape");
  });
  it("increments unconditional writes and allows only one competing CAS, never recreates after delete", async () => {
    const { repo, send } = setup();
    await repo.put(session);
    await repo.put(session);
    expect((await repo.getVersioned(session.id))?.version).toBe(2);
    const results = await Promise.all([
      repo.putIfVersion(session, 2),
      repo.putIfVersion(session, 2),
    ]);
    expect(results).toEqual([{ kind: "updated", version: 3 }, { kind: "conflict" }]);
    const command = send.mock.calls
      .map(([c]) => c)
      .find(
        (c) => c instanceof UpdateItemCommand && c.input.ExpressionAttributeValues?.[":expected"],
      );
    if (!(command instanceof UpdateItemCommand)) throw new Error("Missing CAS");
    expect(command.input.ConditionExpression).toBe(
      "attribute_exists(pk) AND #shape = :shape AND #version = :expected AND #version < :max",
    );
    await repo.delete(session.id);
    await repo.delete(session.id);
    expect(await repo.putIfVersion(session, 3)).toEqual({ kind: "conflict" });
    expect(await repo.get(session.id)).toBeNull();
  });
  it("skips null token protection and leaves expiry to domain checks", async () => {
    const { repo, protector } = setup();
    const absent = createSession({ ...session, refreshToken: null });
    await repo.put(absent);
    expect(await repo.get(session.id)).toEqual(absent);
    expect(protector.protect).not.toHaveBeenCalled();
    expect(protector.unprotect).not.toHaveBeenCalled();
  });
  it("does not overwrite a future shape or expose corrupt body/provider data", async () => {
    const { repo, rows } = setup();
    await repo.put(session);
    const row = required(rows.get("SESSION#hash"));
    row.shape = { N: "2" };
    expect(await repo.get(session.id)).toBeNull();
    await expect(repo.put(session)).rejects.toThrow(
      /^Unable to read or write the cloud session\.$/,
    );
    expect(await repo.putIfVersion(session, 1)).toEqual({ kind: "conflict" });
    row.shape = { N: "1" };
    row.body = { S: "private-data" };
    const result = repo.get(session.id);
    await expect(result).rejects.toThrow(/^Unable to read or write the cloud session\.$/);
    await expect(result).rejects.not.toHaveProperty("cause");
  });
  it("fails before SDK on protection error and never confuses it with CAS conflict", async () => {
    const { repo, send, protector } = setup();
    const error = new Error("private-token");
    error.name = "ConditionalCheckFailedException";
    protector.protect.mockRejectedValueOnce(error);
    await expect(repo.putIfVersion(session, 1)).rejects.toThrow(
      /^Unable to read or write the cloud session\.$/,
    );
    expect(send).not.toHaveBeenCalled();
  });
  it.each([0, -1, NaN, 1.5, Number.MAX_SAFE_INTEGER])(
    "rejects bad version %s without IO",
    async (version) => {
      const { repo, send } = setup();
      expect(await repo.putIfVersion(session, version)).toEqual({ kind: "conflict" });
      expect(send).not.toHaveBeenCalled();
    },
  );
  it("rejects cross-Phase configuration", () => {
    const { send, protector } = setup();
    expect(
      () =>
        new DynamoSessionRepository({
          phase: "dev",
          tableName: "eve-yomawari-prd-table",
          client: { send },
          protector,
        }),
    ).toThrow();
  });
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing fixture");
  return value;
}
