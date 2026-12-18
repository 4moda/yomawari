import { describe, expect, it, vi } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  AccountSessionBinding,
  AddCharacterCommitResult,
  AddCharacterIntent,
  AddCharacterIntentStore,
} from "./add-character-intent.port";
import { ADD_CHARACTER_INTENT_LIFETIME_MS, AddCharacterUseCase } from "./add-character.usecase";

class MemoryIntentFixture implements AddCharacterIntentStore {
  private readonly intents = new Map<string, AddCharacterIntent>();

  insert(intent: AddCharacterIntent): Promise<boolean> {
    if (this.intents.has(intent.state)) return Promise.resolve(false);
    this.intents.set(intent.state, Object.freeze({ ...intent }));
    return Promise.resolve(true);
  }

  consume(
    state: string,
    binding: AccountSessionBinding,
    nowMs: number,
  ): Promise<AddCharacterIntent | null> {
    const current = this.intents.get(state);
    if (
      !current ||
      current.sessionId !== binding.sessionId ||
      current.accountId !== binding.accountId ||
      current.expiresAtMs <= nowMs
    ) {
      return Promise.resolve(null);
    }
    this.intents.delete(state);
    return Promise.resolve(current);
  }
}

const first = toAccountId("first");
const second = toAccountId("second");
const browser = toSessionId("a-browser");
const otherBrowser = toSessionId("another-browser");
const login = {
  characterId: toCharacterId(1234),
  characterName: "Verified Pilot",
  scopes: ["read"],
  refreshToken: "synthetic-secret",
};
const callback = { state: "one-time-state", code: "test-code" };
const redirect = "https://sso.example.test/start?state=one-time-state";

function fixture() {
  const clock = { now: 100 };
  const sessionAccounts = new Map([
    [browser, first],
    [otherBrowser, first],
  ]);
  const startLogin = vi.fn(() => ({
    url: redirect,
    state: callback.state,
    codeVerifier: "synthetic-pkce",
  }));
  const exchangeCode = vi.fn().mockResolvedValue(login);
  const ownerOf = vi.fn().mockResolvedValue(null);
  const commit = vi.fn().mockResolvedValue("linked" satisfies AddCharacterCommitResult);
  const intents = new MemoryIntentFixture();
  const usecase = new AddCharacterUseCase(
    { startLogin, exchangeCode },
    { accountOf: (id) => Promise.resolve(sessionAccounts.get(id) ?? null) },
    intents,
    { accountOf: ownerOf },
    { commit },
    () => clock.now,
  );
  return { usecase, clock, sessionAccounts, exchangeCode, startLogin, ownerOf, commit, intents };
}

describe("add character via a separate SSO intent", () => {
  it("binds the exchange to the saved verifier and returns only an outcome", async () => {
    const f = fixture();
    expect(await f.usecase.start(browser)).toEqual({ kind: "redirect", url: redirect });
    expect(await f.usecase.finish(browser, callback)).toBe("linked");
    expect(f.exchangeCode).toHaveBeenCalledExactlyOnceWith("test-code", "synthetic-pkce");
    expect(f.ownerOf).toHaveBeenCalledExactlyOnceWith(login.characterId);
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(
      { accountId: first, sessionId: browser },
      login,
    );
  });

  it("does not start for a logged-out browser or overwrite a duplicate state", async () => {
    const f = fixture();
    f.sessionAccounts.delete(otherBrowser);
    expect(await f.usecase.start(otherBrowser)).toEqual({ kind: "sessionEnded" });
    expect(f.startLogin).not.toHaveBeenCalled();
    await f.usecase.start(browser);
    expect(await f.usecase.start(browser)).toEqual({ kind: "unavailable" });
    expect(await f.usecase.finish(browser, callback)).toBe("linked");
  });

  it("rejects missing callback data, wrong state, another browser, or the same session now bound to a different account", async () => {
    const f = fixture();
    await f.usecase.start(browser);
    expect(await f.usecase.finish(browser, { state: callback.state })).toBe("invalidCallback");
    expect(await f.usecase.finish(browser, { ...callback, state: "different" })).toBe(
      "invalidIntent",
    );
    expect(await f.usecase.finish(otherBrowser, callback)).toBe("invalidIntent");
    f.sessionAccounts.set(browser, second);
    expect(await f.usecase.finish(browser, callback)).toBe("invalidIntent");
    expect(f.exchangeCode).not.toHaveBeenCalled();
    f.sessionAccounts.set(browser, first);
    expect(await f.usecase.finish(browser, callback)).toBe("linked");
  });

  it("rejects an intent at its expiry without exchanging the code", async () => {
    const f = fixture();
    await f.usecase.start(browser);
    f.clock.now += ADD_CHARACTER_INTENT_LIFETIME_MS;
    expect(await f.usecase.finish(browser, callback)).toBe("invalidIntent");
    expect(f.exchangeCode).not.toHaveBeenCalled();
  });

  it("consumes before exchanging, at most once across competing callbacks", async () => {
    const f = fixture();
    await f.usecase.start(browser);
    const results = await Promise.all([
      f.usecase.finish(browser, callback),
      f.usecase.finish(browser, callback),
    ]);
    expect(results.sort()).toEqual(["invalidIntent", "linked"]);
    expect(f.exchangeCode).toHaveBeenCalledTimes(1);
    expect(f.commit).toHaveBeenCalledTimes(1);
    expect(await f.usecase.finish(browser, callback)).toBe("invalidIntent");
  });

  it("does not commit when the session ends while CCP is processing the code", async () => {
    const f = fixture();
    f.exchangeCode.mockImplementationOnce(() => {
      f.sessionAccounts.delete(browser);
      return Promise.resolve(login);
    });
    await f.usecase.start(browser);
    expect(await f.usecase.finish(browser, callback)).toBe("sessionEnded");
    expect(f.commit).not.toHaveBeenCalled();
  });

  it("rejects another account's existing claim and keeps commit-time denials authoritative", async () => {
    const f = fixture();
    f.ownerOf.mockResolvedValue(second);
    await f.usecase.start(browser);
    expect(await f.usecase.finish(browser, callback)).toBe("characterClaimed");
    expect(f.commit).not.toHaveBeenCalled();

    f.ownerOf.mockResolvedValue(null);
    for (const denied of ["characterClaimed", "sessionEnded"] as const) {
      await f.usecase.start(browser);
      f.commit.mockResolvedValueOnce(denied);
      expect(await f.usecase.finish(browser, callback)).toBe(denied);
    }
  });

  it("sanitizes errors and does not retry an exchanged intent", async () => {
    const f = fixture();
    f.exchangeCode.mockRejectedValueOnce(new Error("private detail"));
    await f.usecase.start(browser);
    expect(await f.usecase.finish(browser, callback)).toBe("exchangeFailed");
    expect(await f.usecase.finish(browser, callback)).toBe("invalidIntent");
    expect(f.commit).not.toHaveBeenCalled();

    await f.usecase.start(browser);
    f.commit.mockRejectedValueOnce(new Error("private storage detail"));
    expect(await f.usecase.finish(browser, callback)).toBe("unavailable");
  });
});
