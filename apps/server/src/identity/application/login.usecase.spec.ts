import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import type { Session, SessionId } from "../domain/session.entity";
import type { EveSso, SsoLogin } from "./eve-sso.port";
import {
  LoginUseCase,
  newSessionSecret,
  sessionIdOf,
  type FinishLoginInput,
} from "./login.usecase";
import type { SessionRepository } from "./session-repository.port";

const login: SsoLogin = {
  characterId: toCharacterId(90000001),
  characterName: "Test Pilot",
  scopes: [],
  refreshToken: "refresh-1",
};

/** Accepts the code "good" with the verifier "verifier-1" only. */
function fakeSso(): EveSso {
  return {
    startLogin: () => ({ url: "https://sso.test/authorize", state: "s1", codeVerifier: "v1" }),
    exchangeCode: (code, verifier) =>
      code === "good" && verifier === "verifier-1"
        ? Promise.resolve(login)
        : Promise.reject(new Error("invalid_grant")),
    revoke: () => Promise.resolve(),
  };
}

/** The application layer cannot use the infrastructure stores, so a Map does here. */
function fakeSessions(): SessionRepository & { saved: Map<SessionId, Session> } {
  const saved = new Map<SessionId, Session>();
  return {
    saved,
    get: (id) => Promise.resolve(saved.get(id) ?? null),
    put: (session) => Promise.resolve(void saved.set(session.id, session)),
    delete: (id) => Promise.resolve(void saved.delete(id)),
  };
}

const now = () => new Date("2026-12-07T12:00:00Z");
const callback: FinishLoginInput = {
  code: "good",
  state: "state-1",
  pending: { state: "state-1", codeVerifier: "verifier-1" },
  oldSecret: null,
};

describe("session secrets", () => {
  it("are new each time, and the key is their SHA-256 in hex", () => {
    const secret = newSessionSecret();

    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes in base64url
    expect(newSessionSecret()).not.toBe(secret);
    expect(sessionIdOf("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("LoginUseCase", () => {
  it("starts with the SSO's authorize URL, state and verifier", () => {
    expect(new LoginUseCase(fakeSso(), fakeSessions()).start()).toEqual({
      url: "https://sso.test/authorize",
      state: "s1",
      codeVerifier: "v1",
    });
  });

  it("saves a session of 30 days under the key of a new secret", async () => {
    const sessions = fakeSessions();

    const result = await new LoginUseCase(fakeSso(), sessions, now).finish(callback);

    if (result.kind !== "loggedIn") throw new Error(result.reason);
    expect(result.session).toEqual({
      id: sessionIdOf(result.secret),
      ...login,
      createdAt: now(),
      expiresAt: new Date("2027-01-06T12:00:00Z"),
    });
    expect([...sessions.saved.values()]).toEqual([result.session]);
  });

  it("deletes the session the browser had and gives a different secret", async () => {
    const sessions = fakeSessions();
    const use = new LoginUseCase(fakeSso(), sessions, now);
    const first = await use.finish(callback);
    if (first.kind !== "loggedIn") throw new Error(first.reason);

    const second = await use.finish({ ...callback, oldSecret: first.secret });

    if (second.kind !== "loggedIn") throw new Error(second.reason);
    expect(second.secret).not.toBe(first.secret);
    expect([...sessions.saved.keys()]).toEqual([sessionIdOf(second.secret)]);
  });

  it.each<[string, Partial<FinishLoginInput>, RegExp]>([
    ["no login cookie", { pending: null }, /login cookie is missing/],
    ["another state", { state: "state-2" }, /state does not match/],
    ["no state", { state: undefined }, /state does not match/],
    ["no code (declined)", { code: undefined }, /no code/],
    ["a code CCP refuses", { code: "bad" }, /EVE SSO did not log in: invalid_grant/],
    [
      "another verifier",
      { pending: { state: "state-1", codeVerifier: "x" } },
      /EVE SSO did not log in/,
    ],
  ])("fails with %s and saves nothing", async (_, overrides, reason) => {
    const sessions = fakeSessions();
    const put = vi.spyOn(sessions, "put");

    const result = await new LoginUseCase(fakeSso(), sessions, now).finish({
      ...callback,
      ...overrides,
    });

    if (result.kind !== "failed") throw new Error("logged in");
    expect(result.reason).toMatch(reason);
    expect(put).not.toHaveBeenCalled();
  });
});
