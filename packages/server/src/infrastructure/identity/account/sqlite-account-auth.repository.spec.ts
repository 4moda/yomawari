import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { startSession, toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { AddCharacterUseCase } from "../../../application/identity/add-character.usecase";
import { SqliteAccountAuthRepository } from "./sqlite-account-auth.repository";
import { SqliteAccountRepository } from "./sqlite-account.repository";

const first = {
  accountId: toAccountId("first"),
  sessionId: toSessionId("first-browser"),
};
const second = {
  accountId: toAccountId("second"),
  sessionId: toSessionId("second-browser"),
};
const pilot = {
  characterId: toCharacterId(3),
  characterName: "Pilot",
  characterOwnerHash: "fake-owner-3",
  scopes: ["read", "map"],
  refreshToken: "synthetic-refresh-token",
};
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
});

function connect(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  cleanup.push(() => {
    db.close();
  });
  return db;
}

async function fixture(path = ":memory:") {
  const db = connect(path);
  const clock = { now: 100 };
  const protector = { protect: vi.fn().mockResolvedValue("protected-fake") };
  const accounts = new SqliteAccountRepository(db);
  const auth = new SqliteAccountAuthRepository(db, protector, () => clock.now);
  accounts.withVerifiedOwner(first.accountId, toCharacterId(1), "fake-owner-1", () => undefined);
  accounts.withVerifiedOwner(second.accountId, toCharacterId(2), "fake-owner-2", () => undefined);
  expect(await auth.register(first, 500_000)).toBe(true);
  expect(await auth.register(second, 500_000)).toBe(true);
  return { db, auth, accounts, clock, protector };
}

function grant(db: DatabaseSync, id = pilot.characterId) {
  return db
    .prepare(
      `SELECT character_name, scopes_json, protected_refresh_token
    FROM account_character_grants WHERE character_id = ?`,
    )
    .get(id);
}

describe("local account authorization", () => {
  it("checks the captured generation inside the synchronous write, not just at preflight", async () => {
    const { db, auth } = await fixture();
    auth.enableSelection();
    const session = startSession({
      ...pilot,
      id: toSessionId("verified-browser"),
      characterId: toCharacterId(1),
      createdAt: new Date(100),
    });
    await auth.seedSelection(session, "fake-owner-1", null);
    expect(await auth.commit({ accountId: first.accountId, sessionId: session.id }, pilot)).toBe(
      "linked",
    );

    const initial = await auth.selection(session.id);
    if (!initial) throw new Error("Missing fake selection");
    expect(await auth.isSelectionCurrent(initial)).toBe(true);
    db.exec("CREATE TABLE fixture_writes (value TEXT NOT NULL)");
    const write = () => {
      db.prepare("INSERT INTO fixture_writes VALUES ('commit')").run();
      return undefined;
    };
    expect(auth.writeWhileSelected(initial, write)).toBe(true);
    expect(await auth.select(session.id, pilot.characterId, 0)).toBe("selected");
    expect(await auth.select(session.id, session.characterId, 1)).toBe("selected");
    expect(auth.writeWhileSelected(initial, write)).toBe(false);
    expect(db.prepare("SELECT count(*) AS writes FROM fixture_writes").get()).toEqual({
      writes: 1,
    });

    const latest = await auth.selection(session.id);
    if (!latest) throw new Error("Missing fake selection");
    expect(() =>
      auth.writeWhileSelected(latest, () => {
        write();
        throw new Error("Synthetic write failure");
      }),
    ).toThrow("Unable to read or store local account authorization.");
    expect(db.prepare("SELECT count(*) AS writes FROM fixture_writes").get()).toEqual({
      writes: 1,
    });
  });

  it("persists and consumes an intent after reopening and stitches it to the real add flow", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yomawari-account-auth-"));
    const path = join(dir, "account.sqlite");
    cleanup.push(() => {
      unlinkSync(path);
      rmdirSync(dir);
    });
    const f = await fixture(path);
    const fakeSso = {
      startLogin: () => ({
        url: "https://login.example.test/",
        state: "state",
        codeVerifier: "pkce",
      }),
      exchangeCode: vi.fn().mockResolvedValue(pilot),
    };
    const starter = new AddCharacterUseCase(
      fakeSso,
      f.auth,
      f.auth,
      f.accounts,
      f.auth,
      () => f.clock.now,
    );
    expect(await starter.start(first.sessionId)).toEqual({
      kind: "redirect",
      url: "https://login.example.test/",
    });

    const db = connect(path);
    const auth = new SqliteAccountAuthRepository(db, f.protector, () => f.clock.now);
    const finisher = new AddCharacterUseCase(
      fakeSso,
      auth,
      auth,
      new SqliteAccountRepository(db),
      auth,
      () => f.clock.now,
    );
    const results = await Promise.all([
      finisher.finish(first.sessionId, { code: "code", state: "state" }),
      starter.finish(first.sessionId, { code: "code", state: "state" }),
    ]);
    expect(results.sort()).toEqual(["invalidIntent", "linked"]);
    expect(fakeSso.exchangeCode).toHaveBeenCalledExactlyOnceWith("code", "pkce");
    expect(await f.accounts.accountOf(pilot.characterId)).toBe(first.accountId);
    expect(grant(db)).toEqual({
      character_name: "Pilot",
      scopes_json: '["read","map"]',
      protected_refresh_token: "protected-fake",
    });
  });

  it("binds intent to both session and account and enforces expiry without relying on cleanup", async () => {
    const f = await fixture();
    const intent = { ...first, state: "state", codeVerifier: "verifier", expiresAtMs: 110 };
    expect(await f.auth.register({ ...first, accountId: second.accountId }, 600_000)).toBe(false);
    expect(await f.auth.insert({ ...intent, accountId: second.accountId })).toBe(false);
    expect(await f.auth.insert(intent)).toBe(true);
    expect(await f.auth.insert({ ...intent, codeVerifier: "different" })).toBe(false);
    expect(await f.auth.consume(intent.state, second, 100)).toBeNull();
    expect(
      await f.auth.consume(intent.state, { ...first, accountId: second.accountId }, 100),
    ).toBeNull();
    f.clock.now = 110;
    expect(await f.auth.consume(intent.state, first, 100)).toBeNull();
    expect(
      f.db.prepare("SELECT count(*) AS count FROM account_add_character_intents").get(),
    ).toEqual({ count: 1 });
    expect(await f.auth.insert({ ...intent, state: "new", expiresAtMs: 111 })).toBe(true);
    expect(f.db.prepare("SELECT state FROM account_add_character_intents").all()).toEqual([
      { state: "new" },
    ]);
    await f.auth.revoke(first.sessionId);
    expect(await f.auth.accountOf(first.sessionId)).toBeNull();
    expect(await f.auth.consume("new", first, 110)).toBeNull();
    expect(f.db.prepare("SELECT state FROM account_add_character_intents").all()).toEqual([]);
  });

  it("checks session expiry inside the transaction after asynchronous protection", async () => {
    const f = await fixture();
    f.protector.protect.mockImplementationOnce(() => {
      f.clock.now = 500_000;
      return Promise.resolve("protected");
    });
    expect(await f.auth.commit(first, pilot)).toBe("sessionEnded");
    expect(await f.accounts.accountOf(pilot.characterId)).toBeNull();
    expect(grant(f.db)).toBeUndefined();
  });

  it("keeps the original grant for an already linked character and refuses another owner", async () => {
    const f = await fixture();
    expect(await f.auth.commit(first, pilot)).toBe("linked");
    expect(
      await f.auth.commit(first, { ...pilot, refreshToken: null, characterName: "New name" }),
    ).toBe("alreadyLinked");
    expect(await f.auth.commit(second, pilot)).toBe("characterClaimed");
    expect(await f.auth.commit(first, { ...pilot, characterOwnerHash: "fake-changed-owner" })).toBe(
      "characterClaimed",
    );
    const missingProof = {
      characterId: pilot.characterId,
      characterName: pilot.characterName,
      scopes: pilot.scopes,
      refreshToken: pilot.refreshToken,
    };
    await expect(f.auth.commit(first, missingProof)).rejects.toThrow(
      "Unable to read or store local account authorization.",
    );
    expect(await f.accounts.accountOf(pilot.characterId)).toBe(first.accountId);
    expect(grant(f.db)?.character_name).toBe("Pilot");
    expect(grant(f.db)?.protected_refresh_token).toBe("protected-fake");
    const other = {
      ...pilot,
      characterId: toCharacterId(4),
      characterOwnerHash: "fake-owner-4",
      refreshToken: null,
    };
    f.protector.protect.mockClear();
    expect(await f.auth.commit(second, other)).toBe("linked");
    expect(f.protector.protect).not.toHaveBeenCalled();
    expect(grant(f.db, other.characterId)?.protected_refresh_token).toBeNull();
  });

  it("does not reopen an old preview claim or infer its owner from a later token", async () => {
    const f = await fixture();
    expect(await f.auth.commit(first, pilot)).toBe("linked");
    f.db.exec("ALTER TABLE account_character_claims DROP COLUMN eve_owner_hash");
    const upgraded = new SqliteAccountAuthRepository(f.db, f.protector, () => f.clock.now);
    upgraded.enableSelection();
    const returning = startSession({
      ...pilot,
      id: toSessionId("returning-browser"),
      createdAt: new Date(f.clock.now),
    });

    expect(await upgraded.commit(first, pilot)).toBe("characterClaimed");
    await expect(upgraded.bindVerifiedSession(returning, pilot.characterOwnerHash)).rejects.toThrow(
      "Unable to read or store local account authorization.",
    );
    await expect(upgraded.seedSelection(returning, pilot.characterOwnerHash, null)).rejects.toThrow(
      "Unable to read or store local account authorization.",
    );
    expect(await upgraded.verifiedAccountOf(returning)).toBeNull();
    expect(await f.accounts.accountOf(pilot.characterId)).toBe(first.accountId);
    expect(grant(f.db)?.protected_refresh_token).toBe("protected-fake");
    expect(
      f.db
        .prepare("SELECT eve_owner_hash FROM account_character_claims WHERE character_id = ?")
        .get(pilot.characterId),
    ).toEqual({ eve_owner_hash: null });
  });

  it("leaves no claim or grant when protection fails or a grant write rolls back", async () => {
    const f = await fixture();
    f.protector.protect.mockRejectedValueOnce(new Error("private synthetic diagnostic"));
    const error = /^Unable to read or store local account authorization\.$/;
    await expect(f.auth.commit(first, pilot)).rejects.toThrow(error);
    expect(await f.accounts.accountOf(pilot.characterId)).toBeNull();
    expect(grant(f.db)).toBeUndefined();
    f.db.exec(`CREATE TRIGGER fail_grant BEFORE INSERT ON account_character_grants
      BEGIN SELECT RAISE(ABORT, 'test failure'); END;`);
    await expect(f.auth.commit(first, pilot)).rejects.toThrow(error);
    expect(await f.accounts.accountOf(pilot.characterId)).toBeNull();
    expect((await f.accounts.get(first.accountId))?.characterIds).toEqual([1]);
    expect(grant(f.db)).toBeUndefined();
  });
});
