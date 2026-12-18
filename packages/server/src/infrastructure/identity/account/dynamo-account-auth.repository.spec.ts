import {
  DeleteItemCommand,
  GetItemCommand,
  TransactWriteItemsCommand,
  TransactionCanceledException,
  type AttributeValue,
  type ConditionCheck,
  type Put,
  type Delete,
} from "@aws-sdk/client-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { AddCharacterUseCase } from "../../../application/identity/add-character.usecase";
import { DynamoAccountAuthRepository } from "./dynamo-account-auth.repository";
import { DynamoAccountRepository } from "./dynamo-account.repository";

type Item = Record<string, AttributeValue>;
function id(item: Item | undefined): string {
  return JSON.stringify([item?.pk?.S, item?.sk?.S]);
}

class DynamoFixture {
  private readonly rows = new Map<string, Item>();
  beforeWrite: (() => void) | null = null;

  get(pk: string, sk: string): Item | undefined {
    return this.rows.get(id({ pk: { S: pk }, sk: { S: sk } }));
  }

  remove(pk: string, sk: string): void {
    this.rows.delete(id({ pk: { S: pk }, sk: { S: sk } }));
  }

  replace(pk: string, sk: string, fields: Item): void {
    const key = id({ pk: { S: pk }, sk: { S: sk } });
    const row = this.rows.get(key);
    if (!row) throw new Error("Missing synthetic row");
    this.rows.set(key, { ...row, ...fields });
  }

  send(command: GetItemCommand | DeleteItemCommand | TransactWriteItemsCommand) {
    if (command instanceof GetItemCommand) {
      expect(command.input.TableName).toBe("eve-yomawari-dev-table");
      expect(command.input.ConsistentRead).toBe(true);
      const row = this.rows.get(id(command.input.Key));
      return Promise.resolve({ $metadata: {}, ...(row ? { Item: row } : {}) });
    }
    if (command instanceof DeleteItemCommand) {
      expect(command.input.TableName).toBe("eve-yomawari-dev-table");
      this.rows.delete(id(command.input.Key));
      return Promise.resolve({ $metadata: {} });
    }

    const before = this.beforeWrite;
    this.beforeWrite = null;
    before?.();
    const writes = command.input.TransactItems ?? [];
    const reasons = writes.map(({ Put: put, Delete: del, ConditionCheck: check }) => {
      const action = put ?? del ?? check;
      if (!action) throw new Error("Unexpected SDK transaction action");
      expect(action.TableName).toBe("eve-yomawari-dev-table");
      const row = this.rows.get(id(put?.Item ?? del?.Key ?? check?.Key));
      return { Code: this.matches(action, row) ? "None" : "ConditionalCheckFailed" };
    });
    if (reasons.some((reason) => reason.Code !== "None")) {
      return Promise.reject(
        new TransactionCanceledException({
          $metadata: {},
          message: "Synthetic canceled",
          CancellationReasons: reasons,
        }),
      );
    }
    for (const { Put: put, Delete: del } of writes) {
      if (put?.Item) this.rows.set(id(put.Item), put.Item);
      if (del?.Key) this.rows.delete(id(del.Key));
    }
    return Promise.resolve({ $metadata: {} });
  }

  private matches(action: Put | Delete | ConditionCheck, row: Item | undefined): boolean {
    const condition = action.ConditionExpression;
    if (condition === "attribute_not_exists(pk)") return !row;
    if (!condition) throw new Error("Missing transaction condition");
    return condition.split(" AND ").every((part) => {
      const tokens = /^(\S+) (=|>) (:\S+)$/.exec(part);
      const [, field, operator, ref] = tokens ?? [];
      if (!field || !operator || !ref) throw new Error("Unknown synthetic condition");
      const left = row?.[action.ExpressionAttributeNames?.[field] ?? field];
      const right = action.ExpressionAttributeValues?.[ref];
      if (!left || !right) return false;
      return operator === ">"
        ? Number(left.N) > Number(right.N)
        : left.N === right.N && left.S === right.S;
    });
  }
}

const first = { accountId: toAccountId("first"), sessionId: toSessionId("first-browser") };
const second = { accountId: toAccountId("second"), sessionId: toSessionId("second-browser") };
const subject = toCharacterId(3);
const pilot = {
  characterId: subject,
  characterName: "Pilot",
  scopes: ["map"],
  refreshToken: "synthetic",
};
const sessionPk = "SESSION#first-browser";
const sessionSk = "ACCOUNT#SESSION";
const intentPk = "SSO#ADD#state";

async function fixture() {
  const client = new DynamoFixture();
  const config = { client, phase: "dev", tableName: "eve-yomawari-dev-table" };
  const clock = { now: 100 };
  const protector = { protect: vi.fn().mockResolvedValue("protected-fake") };
  const auth = new DynamoAccountAuthRepository(config, protector, () => clock.now);
  const accounts = new DynamoAccountRepository(config);
  await accounts.create(first.accountId, toCharacterId(1));
  await accounts.create(second.accountId, toCharacterId(2));
  expect(await auth.register(first, 500_001)).toBe(true);
  expect(await auth.register(second, 500_001)).toBe(true);
  return { client, config, auth, clock, protector, accounts };
}

describe("Dynamo account authorization", () => {
  it("writes Phase-matched session/intent TTL but enforces exact expiry and binding", async () => {
    const f = await fixture();
    const intent = { ...first, state: "state", codeVerifier: "verifier", expiresAtMs: 1101 };
    expect(f.client.get(sessionPk, sessionSk)?.ttl?.N).toBe("501");
    expect(await f.auth.register({ ...first, accountId: second.accountId }, 600_000)).toBe(false);
    expect(await f.auth.register({ ...first, accountId: toAccountId("missing") }, 600_000)).toBe(
      false,
    );
    expect(await f.auth.insert({ ...intent, accountId: second.accountId })).toBe(false);
    expect(await f.auth.insert(intent)).toBe(true);
    expect(f.client.get(intentPk, "INTENT")?.ttl?.N).toBe("2");
    expect(await f.auth.insert({ ...intent, codeVerifier: "different" })).toBe(false);
    expect(await f.auth.consume(intent.state, second, 100)).toBeNull();
    f.clock.now = 1101;
    expect(await f.auth.consume(intent.state, first, 100)).toBeNull();
    expect(f.client.get(intentPk, "INTENT")).toBeDefined();
    f.clock.now = 500_001;
    expect(await f.auth.accountOf(first.sessionId)).toBeNull();
    expect(f.client.get(sessionPk, sessionSk)).toBeDefined();
  });

  it("conditions consumption on the currently read verifier and a still-live session", async () => {
    const f = await fixture();
    const intent = { ...first, state: "state", codeVerifier: "verifier", expiresAtMs: 1101 };
    await f.auth.insert(intent);
    f.client.beforeWrite = () => {
      f.client.replace(intentPk, "INTENT", { codeVerifier: { S: "new" } });
    };
    expect(await f.auth.consume(intent.state, first, 100)).toBeNull();
    f.client.beforeWrite = () => {
      f.client.remove(sessionPk, sessionSk);
    };
    expect(await f.auth.consume(intent.state, first, 100)).toBeNull();
    expect(f.client.get(intentPk, "INTENT")?.codeVerifier?.S).toBe("new");
    await f.auth.revoke(first.sessionId);
    expect(await f.auth.consume(intent.state, first, 100)).toBeNull();
  });

  it("completes exactly one competing callback using synthetic SSO and one atomic grant write", async () => {
    const f = await fixture();
    const fakeSso = {
      startLogin: () => ({
        url: "https://login.example.test/",
        state: "state",
        codeVerifier: "pkce",
      }),
      exchangeCode: vi.fn().mockResolvedValue(pilot),
    };
    const usecase = new AddCharacterUseCase(
      fakeSso,
      f.auth,
      f.auth,
      f.accounts,
      f.auth,
      () => f.clock.now,
    );
    expect(await usecase.start(first.sessionId)).toEqual({
      kind: "redirect",
      url: "https://login.example.test/",
    });
    const result = await Promise.all([
      usecase.finish(first.sessionId, { code: "code", state: "state" }),
      usecase.finish(first.sessionId, { code: "code", state: "state" }),
    ]);
    expect(result.sort()).toEqual(["invalidIntent", "linked"]);
    expect(fakeSso.exchangeCode).toHaveBeenCalledExactlyOnceWith("code", "pkce");
    expect(await f.accounts.accountOf(subject)).toBe(first.accountId);
    expect((await f.accounts.get(first.accountId))?.characterIds).toEqual([1, subject]);
    expect(f.client.get("CHARACTER#3", "ACCOUNT#GRANT")?.protectedRefreshToken?.S).toBe(
      "protected-fake",
    );
    expect(f.client.get("CHARACTER#3", "ACCOUNT#GRANT")?.ttl).toBeUndefined();
    expect(await f.auth.commit(first, { ...pilot, refreshToken: null })).toBe("alreadyLinked");
    expect(await f.auth.commit(second, pilot)).toBe("characterClaimed");
    expect(f.client.get("CHARACTER#3", "ACCOUNT#GRANT")?.protectedRefreshToken?.S).toBe(
      "protected-fake",
    );
  });

  it("applies none of the grant/claim/roster writes when session is revoked before commit", async () => {
    const f = await fixture();
    f.client.beforeWrite = () => {
      f.client.remove(sessionPk, sessionSk);
    };
    expect(await f.auth.commit(first, pilot)).toBe("sessionEnded");
    expect(await f.accounts.accountOf(subject)).toBeNull();
    expect((await f.accounts.get(first.accountId))?.characterIds).toEqual([1]);
    expect(f.client.get("CHARACTER#3", "ACCOUNT#GRANT")).toBeUndefined();
  });

  it("fails closed when token protection fails, skips protection for null, and rejects cross-Phase config", async () => {
    const f = await fixture();
    expect(
      () => new DynamoAccountAuthRepository({ ...f.config, phase: "prd" }, f.protector),
    ).toThrow("Phase-matched");
    f.protector.protect.mockRejectedValueOnce(new Error("synthetic secret diagnostic"));
    await expect(f.auth.commit(first, pilot)).rejects.toThrow(
      /^Unable to read or store cloud account authorization\.$/,
    );
    expect(await f.accounts.accountOf(subject)).toBeNull();
    expect(f.client.get("CHARACTER#3", "ACCOUNT#GRANT")).toBeUndefined();
    f.protector.protect.mockClear();
    expect(await f.auth.commit(first, { ...pilot, refreshToken: null })).toBe("linked");
    expect(f.protector.protect).not.toHaveBeenCalled();
    expect(f.client.get("CHARACTER#3", "ACCOUNT#GRANT")?.protectedRefreshToken).toBeUndefined();
  });
});
