import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { SsoInvalidGrantError, type EveSso } from "../../../application/identity/eve-sso.port";
import { AccountGrantTokenUseCase } from "../../../application/identity/account-grant-token.usecase";
import { SqliteAccountAuthRepository } from "./sqlite-account-auth.repository";
import { SqliteAccountGrantRepository } from "./sqlite-account-grant.repository";
import { SqliteAccountRepository } from "./sqlite-account.repository";

const accountId = toAccountId("first");
const otherAccount = toAccountId("second");
const first = { accountId, sessionId: toSessionId("one") };
const anotherBrowser = { accountId, sessionId: toSessionId("two") };
const foreignBrowser = { accountId: otherAccount, sessionId: toSessionId("foreign") };
const characterId = toCharacterId(3);
const key = { accountId, characterId };
const pilot = {
  characterId,
  characterName: "Pilot",
  characterOwnerHash: "synthetic-owner",
  scopes: ["map", "read"],
  refreshToken: "synthetic-one",
};
const handles: DatabaseSync[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

async function fixture() {
  const db = new DatabaseSync(":memory:");
  handles.push(db);
  const protector = {
    protect: vi.fn((raw: string) => Promise.resolve("protected:" + raw)),
    unprotect: vi.fn((stored: string) => Promise.resolve(stored.slice("protected:".length))),
  };
  const accounts = new SqliteAccountRepository(db);
  const auth = new SqliteAccountAuthRepository(db, protector, () => 100);
  const grants = new SqliteAccountGrantRepository(db, protector);
  await accounts.create(accountId, toCharacterId(1));
  await accounts.create(otherAccount, toCharacterId(2));
  await auth.register(first, 500_000);
  await auth.register(anotherBrowser, 500_000);
  await auth.register(foreignBrowser, 500_000);
  await auth.commit(first, pilot);
  protector.protect.mockClear();
  return { db, protector, auth, grants };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {
    throw new Error("Missing test promise resolver");
  };
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function upstream(
  refreshToken = "synthetic-two",
  ownerHash: string | null = pilot.characterOwnerHash,
) {
  return {
    characterId,
    accessToken: "fake-access",
    ...(ownerHash === null ? {} : { characterOwnerHash: ownerHash }),
    expiresAt: new Date(10_000),
    scopes: ["map"],
    refreshToken,
  };
}

describe("canonical SQLite character grants", () => {
  it("presents token-free metadata and only opens an owned protected credential", async () => {
    const f = await fixture();
    const metadata = await f.grants.metadata(key);
    expect(metadata?.revision).toMatch(/^[0-9a-f-]+$/);
    expect(metadata?.scopes).toEqual(pilot.scopes);
    expect(metadata).not.toHaveProperty("characterOwnerHash");
    expect(f.protector.unprotect).not.toHaveBeenCalled();
    expect(await f.grants.credential({ accountId: otherAccount, characterId })).toBeNull();
    expect(f.protector.unprotect).not.toHaveBeenCalled();
    expect(await f.grants.credential(key)).toEqual({
      ...metadata,
      characterOwnerHash: pilot.characterOwnerHash,
      refreshToken: pilot.refreshToken,
    });
    expect(f.protector.unprotect).toHaveBeenCalledExactlyOnceWith("protected:synthetic-one");
  });

  it("adds a revision to pre-existing experimental grants without copying legacy data", async () => {
    const f = await fixture();
    f.db.exec("ALTER TABLE account_character_grants DROP COLUMN revision");
    const reopened = new SqliteAccountGrantRepository(f.db, f.protector);
    expect(await reopened.metadata(key)).toEqual({ revision: "", scopes: pilot.scopes });
    expect((await reopened.credential(key))?.refreshToken).toBe(pilot.refreshToken);
    expect(await reopened.metadata({ accountId, characterId: toCharacterId(1) })).toBeNull();
    expect(await reopened.rotate(key, "", ["map"], "replacement")).not.toBeNull();
    expect((await reopened.credential(key))?.refreshToken).toBe("replacement");
  });

  it("does not open or rotate a preexisting credential without verified ownership", async () => {
    const f = await fixture();
    const stored = await f.grants.metadata(key);
    if (!stored) throw new Error("Missing fixture metadata");
    f.db
      .prepare("UPDATE account_character_claims SET eve_owner_hash = NULL WHERE character_id = ?")
      .run(characterId);
    const refresh = vi.fn<EveSso["refresh"]>().mockResolvedValue(upstream());
    const tokens = new AccountGrantTokenUseCase(f.auth, f.grants, { refresh }, () => 100);
    expect(await tokens.refresh(first, characterId)).toBeNull();
    expect(await f.grants.rotate(key, stored.revision, ["map"], "replacement")).toBeNull();
    expect(f.protector.unprotect).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes the grant without touching the browser session and keeps logout from stranding a rotation", async () => {
    const f = await fixture();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockImplementationOnce(async () => {
        await f.auth.revoke(first.sessionId);
        return upstream();
      })
      .mockResolvedValueOnce(upstream("synthetic-three"));
    const tokens = new AccountGrantTokenUseCase(f.auth, f.grants, { refresh }, () => 100);
    expect(await tokens.refresh(first, characterId)).toBeNull();
    expect((await f.grants.credential(key))?.refreshToken).toBe("synthetic-two");
    expect(await tokens.refresh(anotherBrowser, characterId)).toEqual({
      characterId,
      accessToken: "fake-access",
      scopes: ["map"],
    });
    expect(refresh.mock.calls).toEqual([["synthetic-one"], ["synthetic-two"]]);
    expect(await f.auth.accountOf(anotherBrowser.sessionId)).toBe(accountId);
  });

  it("does not overwrite or return a token when another writer already rotated the grant", async () => {
    const f = await fixture();
    const refresh = vi.fn<EveSso["refresh"]>(async () => {
      const snapshot = await f.grants.metadata(key);
      if (!snapshot) throw new Error("Missing fixture grant");
      expect(await f.grants.rotate(key, snapshot.revision, ["map"], "newer")).not.toBeNull();
      return upstream("older");
    });
    const tokens = new AccountGrantTokenUseCase(f.auth, f.grants, { refresh }, () => 100);
    expect(await tokens.refresh(first, characterId)).toBeNull();
    expect((await f.grants.credential(key))?.refreshToken).toBe("newer");
  });

  it("does not resurrect a deleted grant or overwrite a fresh grant at the same character ID", async () => {
    const f = await fixture();
    const refresh = vi.fn<EveSso["refresh"]>(async () => {
      f.db.prepare("DELETE FROM account_character_grants WHERE character_id = ?").run(characterId);
      f.db.prepare("DELETE FROM account_character_claims WHERE character_id = ?").run(characterId);
      expect(await f.auth.commit(first, { ...pilot, refreshToken: "new-link" })).toBe("linked");
      return upstream("old-link");
    });
    const tokens = new AccountGrantTokenUseCase(f.auth, f.grants, { refresh }, () => 100);
    expect(await tokens.refresh(first, characterId)).toBeNull();
    expect((await f.grants.credential(key))?.refreshToken).toBe("new-link");
  });

  it("rejects a foreign/session mismatch before contacting SSO and never trusts a wider or different grant", async () => {
    const f = await fixture();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockResolvedValueOnce(upstream("synthetic-two", null))
      .mockResolvedValueOnce({ ...upstream(), characterOwnerHash: "different-owner" })
      .mockResolvedValueOnce({ ...upstream(), characterId: toCharacterId(99) })
      .mockResolvedValueOnce({ ...upstream(), scopes: ["ungranted"] })
      .mockRejectedValueOnce(new SsoInvalidGrantError("synthetic upstream rejection"));
    const tokens = new AccountGrantTokenUseCase(f.auth, f.grants, { refresh }, () => 100);
    expect(await tokens.refresh(foreignBrowser, characterId)).toBeNull();
    expect(await tokens.refresh({ ...first, accountId: otherAccount }, characterId)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    const original = await f.grants.metadata(key);
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(await tokens.refresh(first, characterId)).toBeNull();
    }
    expect(await f.grants.metadata(key)).toEqual(original);
    expect((await f.grants.credential(key))?.refreshToken).toBe(pilot.refreshToken);
  });

  it("serializes refreshes by canonical grant even for different browser sessions", async () => {
    const f = await fixture();
    const wait = deferred<ReturnType<typeof upstream>>();
    const started = deferred<undefined>();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockImplementationOnce(() => {
        started.resolve(undefined);
        return wait.promise;
      })
      .mockResolvedValueOnce(upstream("synthetic-three"));
    const tokens = new AccountGrantTokenUseCase(f.auth, f.grants, { refresh }, () => 100);
    const firstRefresh = tokens.refresh(first, characterId);
    const secondRefresh = tokens.refresh(anotherBrowser, characterId);
    await started.promise;
    expect(refresh).toHaveBeenCalledTimes(1);
    wait.resolve(upstream());
    expect(
      (await Promise.all([firstRefresh, secondRefresh])).map((token) => token?.characterId),
    ).toEqual([characterId, characterId]);
    expect(refresh.mock.calls).toEqual([["synthetic-one"], ["synthetic-two"]]);
  });

  it("never falls back to plaintext or replaces a grant on protection failure", async () => {
    const f = await fixture();
    const meta = await f.grants.metadata(key);
    if (!meta) throw new Error("Missing fixture metadata");
    f.protector.unprotect.mockRejectedValueOnce(new Error("private synthetic diagnostic"));
    const message = /^Unable to read or rotate the local account grant\.$/;
    await expect(f.grants.credential(key)).rejects.toThrow(message);
    f.protector.protect.mockRejectedValueOnce(new Error("private synthetic diagnostic"));
    await expect(f.grants.rotate(key, meta.revision, ["map"], "replacement")).rejects.toThrow(
      message,
    );
    expect(await f.grants.metadata(key)).toEqual(meta);
    expect((await f.grants.credential(key))?.refreshToken).toBe(pilot.refreshToken);
  });
});
