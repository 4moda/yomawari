import {
  GetItemCommand,
  UpdateItemCommand,
  DeleteItemCommand,
  type DynamoDBClient,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { describe, it, expect, expectTypeOf, vi } from "vitest";
import {
  createSession,
  createSessionMetadata,
  toSessionId,
} from "@yomawari/shared/domain/identity/session.entity";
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
      const removed = rows.get(key);
      rows.delete(key);
      return {
        $metadata: {},
        Attributes: command.input.ReturnValues === "ALL_OLD" ? removed : undefined,
      };
    }
    const old = rows.get(key);
    const ids = command.input.ExpressionAttributeValues?.[":ids"]?.SS;
    if (ids) {
      rows.set(key, { ids: { SS: [...new Set([...(old?.ids?.SS ?? []), ...ids])] } });
      return { $metadata: {} };
    }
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
  it("lists a character's session before saving it, until the list is forgotten", async () => {
    const { repo, send } = setup();
    expect(await repo.idsOf(session.characterId)).toEqual([]);
    send.mockClear();
    await repo.put(session);
    expect(send.mock.calls.map(([c]) => c.input.Key?.pk?.S)).toEqual([
      "SESSIONS#character:90000001",
      "SESSION#hash",
    ]);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      UpdateExpression: "ADD #ids :ids SET #ttl = :ttl",
      ExpressionAttributeValues: { ":ids": { SS: ["hash"] }, ":ttl": { N: "1769904001" } },
    });
    await repo.put(createSession({ ...session, id: toSessionId("second") }));
    // Refreshing the token does not touch the list.
    send.mockClear();
    await repo.putIfVersion(session, 1);
    expect(send).toHaveBeenCalledOnce();

    expect(await repo.idsOf(session.characterId)).toEqual(["hash", "second"]);
    await repo.forgetIds(session.characterId);
    expect(await repo.idsOf(session.characterId)).toEqual([]);
    expect(await repo.get(session.id)).toEqual(session);

    send.mockRejectedValue(new Error("private"));
    for (const step of [
      repo.idsOf(session.characterId),
      repo.forgetIds(session.characterId),
      repo.put(session),
    ]) {
      await expect(step).rejects.toThrow("Unable to read or write");
    }
  });

  it("reads validated metadata without decrypting even when KMS cannot decrypt", async () => {
    const { repo, protector, rows } = setup();
    await repo.put(session);
    protector.unprotect.mockRejectedValue(new Error("private KMS failure"));
    expect(await repo.getMetadata(session.id)).toEqual(createSessionMetadata(session));
    expect(protector.unprotect).not.toHaveBeenCalled();
    const row = required(rows.get("SESSION#hash"));
    row.pk = { S: "SESSION#wrong-owner" };
    await expect(repo.getMetadata(session.id)).rejects.toThrow("Unable to read or write");
    expect(protector.unprotect).not.toHaveBeenCalled();
  });

  it("takes the exact removed row atomically, without eager decryption or CAS resurrection", async () => {
    const { repo, protector, send } = setup();
    await repo.put(session);
    const read = required((await repo.takeForLogout(session.id)) ?? undefined);
    expect(send.mock.lastCall?.[0]).toBeInstanceOf(DeleteItemCommand);
    expect(send.mock.lastCall?.[0].input).toEqual({
      TableName: "eve-yomawari-dev-table",
      Key: { pk: { S: "SESSION#hash" }, sk: { S: "SESSION" } },
      ReturnValues: "ALL_OLD",
    });
    expect(protector.unprotect).not.toHaveBeenCalled();
    expect(await repo.getMetadata(session.id)).toBeNull();
    expect(await repo.putIfVersion(session, 1)).toEqual({ kind: "conflict" });
    expect(await repo.takeForLogout(session.id)).toBeNull();
    expect(await read()).toBe("private-token");
    expect(protector.unprotect).toHaveBeenCalledWith("kms:v1:cipher");
  });

  it("can remove malformed rows and sanitizes the deferred read failure", async () => {
    const { repo, rows, protector } = setup();
    await repo.put(session);
    required(rows.get("SESSION#hash")).body = { S: "private malformed JSON" };
    const read = required((await repo.takeForLogout(session.id)) ?? undefined);
    await expect(read()).rejects.toThrow(/^Unable to read or write the cloud session\.$/);
    expect(await repo.getMetadata(session.id)).toBeNull();
    expect(protector.unprotect).not.toHaveBeenCalled();
  });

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
    const update = send.mock.calls
      .map(([c]) => c)
      .find((c) => c instanceof UpdateItemCommand && c.input.Key?.pk?.S === "SESSION#hash");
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
