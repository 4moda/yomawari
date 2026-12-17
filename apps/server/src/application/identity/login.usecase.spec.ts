import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/domain/identity/session.entity";
import type { EveSso, SsoLogin } from "./eve-sso.port";
import { LoginUseCase, type FinishLoginInput } from "./login.usecase";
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
    startLogin: () => ({ url: "https://sso.test/authorize", state: "s1", codeVerifier: "v1" }),
    exchangeCode: (code, verifier) => {
      if (verifier !== "verifier-1") return Promise.reject(new Error("invalid_grant"));
      if (code === "good") return Promise.resolve(login);
      if (code === "blank") return Promise.resolve({ ...login, characterName: " " });
      return Promise.reject(new Error("invalid_grant"));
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
  pending: { state: "state-1", codeVerifier: "verifier-1" },
  oldSecret: null,
};

function useCase(
  sessions = fakeSessions(),
  esiTokens: { evict: (id: SessionId) => void } | null = null,
) {
  return new LoginUseCase(fakeSso(), sessions, fakeSecrets(), esiTokens, now);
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

  it.each<[string, Partial<FinishLoginInput>, RegExp]>([
    ["no login cookie", { pending: null }, /login cookie is missing/],
    ["another state", { state: "state-2" }, /state is missing or does not match/],
    ["no state", { state: undefined }, /state is missing/],
    ["an empty state", { state: "", pending: { state: "", codeVerifier: "verifier-1" } }, /state/],
    ["no code (declined)", { code: undefined }, /no code/],
    ["a code CCP refuses", { code: "bad" }, /EVE SSO did not log in: invalid_grant/],
    ["another verifier", { pending: { state: "state-1", codeVerifier: "x" } }, /did not log in/],
    ["a login that breaks a session rule", { code: "blank" }, /no name/],
  ])("fails with %s and saves nothing", async (_, overrides, reason) => {
    const sessions = fakeSessions();
    const put = vi.spyOn(sessions, "put");
    const remove = vi.spyOn(sessions, "delete");

    const result = await useCase(sessions).finish({ ...callback, oldSecret: "old", ...overrides });

    if (result.kind !== "failed") throw new Error("logged in");
    expect(result.reason).toMatch(reason);
    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
