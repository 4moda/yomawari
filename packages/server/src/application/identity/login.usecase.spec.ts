import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import type { ConfirmCharacterOwnerUseCase } from "./confirm-character-owner.usecase";
import { SsoInvalidGrantError, type EveSso, type SsoLogin } from "./eve-sso.port";
import {
  LoginUseCase,
  type FinishLoginFailureReason,
  type FinishLoginInput,
} from "./login.usecase";
import type { OwnedDataLifetime } from "./owned-data-lifetime.port";
import type { SessionRepository } from "./session-repository.port";
import type { SessionSecrets } from "./session-secrets.port";

const login: SsoLogin = {
  characterId: toCharacterId(90000001),
  characterName: "Test Pilot",
  scopes: [],
  refreshToken: null, // login only: CCP gives no refresh token without scopes
};

/** Accepts the code "good" with the verifier "verifier-1" only; "blank" gives a nameless login. */
function fakeSso(): EveSso {
  return {
    startLogin: () => ({
      url: "https://sso.test/authorize",
      state: "s1",
      codeVerifier: "v1",
    }),
    exchangeCode: (code, verifier) => {
      if (verifier !== "verifier-1") {
        return Promise.reject(new SsoInvalidGrantError("SENTINEL_INVALID_GRANT_VERIFIER"));
      }
      if (code === "good") return Promise.resolve(login);
      if (code === "blank") return Promise.resolve({ ...login, characterName: " " });
      if (code === "upstream-error") {
        return Promise.reject(new Error("SENTINEL_EXCHANGE_UPSTREAM_SECRET"));
      }
      return Promise.reject(new SsoInvalidGrantError("SENTINEL_INVALID_GRANT_CODE"));
    },
    refresh: () => Promise.reject(new Error("not used")),
    revoke: () => Promise.resolve(),
  };
}

/** The application layer cannot use the infrastructure stores, so a Map does here. */
function fakeSessions(): SessionRepository & { saved: Map<SessionId, Session> } {
  const saved = new Map<SessionId, Session>();
  const versions = new Map<SessionId, number>();
  return {
    saved,
    getMetadata: () => Promise.reject(new Error("not used")),
    idsOf: () => Promise.reject(new Error("not used")),
    forgetIds: () => Promise.reject(new Error("not used")),
    takeForLogout: () => Promise.reject(new Error("not used")),
    get: (id) => Promise.resolve(saved.get(id) ?? null),
    getVersioned: (id) => {
      const found = saved.get(id);
      const version = versions.get(id);
      return Promise.resolve(
        found !== undefined && version !== undefined ? { session: found, version } : null,
      );
    },
    put: (session) => {
      saved.set(session.id, session);
      versions.set(session.id, (versions.get(session.id) ?? 0) + 1);
      return Promise.resolve();
    },
    putIfVersion: (session, expectedVersion) => {
      if (!saved.has(session.id) || versions.get(session.id) !== expectedVersion) {
        return Promise.resolve({ kind: "conflict" });
      }
      const version = expectedVersion + 1;
      saved.set(session.id, session);
      versions.set(session.id, version);
      return Promise.resolve({ kind: "updated", version });
    },
    delete: (id) => {
      saved.delete(id);
      versions.delete(id);
      return Promise.resolve();
    },
  };
}

/** Secrets "secret-1", "secret-2", …, keyed as "id-<secret>". */
function fakeSecrets(): SessionSecrets {
  let count = 0;
  return {
    newSecret: () => `secret-${String(++count)}`,
    idOf: (secret) => toSessionId(`id-${secret}`),
  };
}

const now = () => new Date("2026-12-07T12:00:00Z");
const callback: FinishLoginInput = {
  code: "good",
  state: "state-1",
  pending: { state: "state-1", codeVerifier: "verifier-1", add: false },
  oldSecret: null,
};

function useCase(
  sessions = fakeSessions(),
  esiTokens: { evict: (id: SessionId) => void } | null = null,
  ownedData: OwnedDataLifetime | null = null,
  owner: ConstructorParameters<typeof LoginUseCase>[5] = null,
) {
  return new LoginUseCase(
    fakeSso(),
    sessions,
    fakeSecrets(),
    esiTokens,
    ownedData,
    owner,
    null,
    now,
  );
}

describe("LoginUseCase", () => {
  it("starts with the SSO's authorize URL, state and verifier", () => {
    expect(useCase().start()).toEqual({
      url: "https://sso.test/authorize",
      state: "s1",
      codeVerifier: "v1",
    });
  });

  it("saves a session of 30 days under the key of a new secret", async () => {
    const sessions = fakeSessions();

    const result = await useCase(sessions).finish(callback);

    expect(result).toEqual({
      kind: "loggedIn",
      secret: "secret-1",
      session: {
        id: "id-secret-1",
        ...login,
        createdAt: now(),
        expiresAt: new Date("2027-01-06T12:00:00Z"),
      },
    });
    expect([...sessions.saved.keys()]).toEqual(["id-secret-1"]);
  });

  it("puts off the expiry of the pilot's saved data, and logs in even when that fails", async () => {
    const extend = vi.fn<OwnedDataLifetime["extend"]>(() => Promise.resolve());
    const use = useCase(fakeSessions(), null, { extend });
    await use.finish({ ...callback, code: "bad" });
    expect(extend).not.toHaveBeenCalled();
    await use.finish(callback);
    expect(extend).toHaveBeenCalledExactlyOnceWith("character:90000001");

    extend.mockRejectedValue(new Error("private"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await use.finish(callback)).kind).toBe("loggedIn");
    expect(warn.mock.calls).toEqual([[{ event: "owned_data_extend_failed" }]]);
    warn.mockRestore();
  });

  it("starts no session until the character's owner is confirmed", async () => {
    const sessions = fakeSessions();
    const confirm = vi.fn<ConfirmCharacterOwnerUseCase["confirm"]>();
    confirm.mockRejectedValueOnce(new Error("store down"));
    const use = useCase(sessions, null, null, { confirm });
    const sessionEndHooks = { onEnd: vi.fn() };
    const input = { ...callback, sessionEndHooks };
    expect(await use.finish(input)).toEqual({ kind: "failed", reason: "owner_check_failed" });
    expect(sessions.saved.size).toBe(0);

    confirm.mockImplementationOnce(() => {
      expect(sessions.saved.size).toBe(0);
      return Promise.resolve();
    });
    expect((await use.finish(input)).kind).toBe("loggedIn");
    expect(confirm).toHaveBeenLastCalledWith(login.characterId, undefined, sessionEndHooks);
  });

  it("deletes the session the browser had, evicts its cached ESI token, and gives a new secret", async () => {
    const sessions = fakeSessions();
    const evict = vi.fn();
    const use = useCase(sessions, { evict });
    await use.finish(callback);

    const second = await use.finish({ ...callback, oldSecret: "secret-1" });

    expect(second).toMatchObject({ kind: "loggedIn", secret: "secret-2" });
    expect([...sessions.saved.keys()]).toEqual(["id-secret-2"]);
    expect(evict).toHaveBeenCalledTimes(1);
    expect(evict).toHaveBeenCalledWith("id-secret-1");
  });

  it.each<[string, Partial<FinishLoginInput>, FinishLoginFailureReason]>([
    ["no login cookie", { pending: null }, "missing_login_cookie"],
    ["another state", { state: "state-2" }, "state_mismatch"],
    ["no state", { state: undefined }, "state_mismatch"],
    [
      "an empty state",
      { state: "", pending: { state: "", codeVerifier: "verifier-1", add: false } },
      "state_mismatch",
    ],
    ["no code (declined)", { code: undefined }, "missing_code"],
    ["a code CCP refuses with invalid_grant", { code: "bad" }, "invalid_grant"],
    [
      "another verifier",
      { pending: { state: "state-1", codeVerifier: "x", add: false } },
      "invalid_grant",
    ],
    ["an upstream exchange error", { code: "upstream-error" }, "code_exchange_failed"],
    ["a login that breaks a session rule", { code: "blank" }, "invalid_session"],
  ])("fails with %s using a fixed reason code and saves nothing", async (_, overrides, reason) => {
    const sessions = fakeSessions();
    const put = vi.spyOn(sessions, "put");
    const remove = vi.spyOn(sessions, "delete");

    const result = await useCase(sessions).finish({ ...callback, oldSecret: "old", ...overrides });

    if (result.kind !== "failed") throw new Error("logged in");
    expect(result.reason).toBe(reason);
    expect(result.reason).not.toContain("SENTINEL_");
    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
