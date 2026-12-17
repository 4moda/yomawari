import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { EsiAccessToken, EsiTokenUseCase } from "../../application/identity/esi-token.usecase";
import type { EveSso } from "../../application/identity/eve-sso.port";
import { LoginUseCase } from "../../application/identity/login.usecase";
import type { SessionRepository } from "../../application/identity/session-repository.port";
import type { SessionSecrets } from "../../application/identity/session-secrets.port";
import { SessionUseCase } from "../../application/identity/session.usecase";
import {
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/domain/identity/session.entity";
import { AuthController, type AuthCookieValues } from "./auth.controller";

const WEB = "http://localhost:5173";

/** Accepts the code "good" with the verifier "ver"; logs in without scopes or refresh token. */
const sso: EveSso = {
  startLogin: () => ({ url: "https://sso.test/authorize?x=1", state: "st", codeVerifier: "ver" }),
  exchangeCode: (code, verifier) =>
    code === "good" && verifier === "ver"
      ? Promise.resolve({
          characterId: toCharacterId(90000001),
          characterName: "Test Pilot",
          scopes: [],
          refreshToken: null,
        })
      : Promise.reject(new Error("invalid_grant")),
  refresh: () => Promise.reject(new Error("not used")),
  revoke: () => Promise.resolve(),
};

/** Secrets "secret-1", "secret-2", …, keyed as "id-<secret>". */
function fakeSecrets(): SessionSecrets {
  let count = 0;
  return {
    newSecret: () => `secret-${String(++count)}`,
    idOf: (secret) => toSessionId(`id-${secret}`),
  };
}

function fakeSessions(): SessionRepository {
  const saved = new Map<SessionId, Session>();
  const versions = new Map<SessionId, number>();
  return {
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

function controller(
  configured = true,
  sessions = fakeSessions(),
  esiTokens: Pick<EsiTokenUseCase, "getAccessToken"> | null = null,
) {
  const secrets = fakeSecrets();
  return new AuthController(
    configured ? new LoginUseCase(sso, sessions, secrets) : null,
    new SessionUseCase(sessions, secrets, configured ? sso : null),
    WEB,
    esiTokens,
  );
}

const none: AuthCookieValues = { login: undefined, session: undefined };
const pending: AuthCookieValues = { login: "st.ver", session: undefined };

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AuthController", () => {
  it("starts a login: CCP's URL, and the state and verifier for the login cookie", () => {
    expect(controller().startLogin()).toEqual({
      redirect: "https://sso.test/authorize?x=1",
      loginCookie: "st.ver",
    });
  });

  it("finishes a login: back to the web with a 30-day session, then knows the character", async () => {
    const auth = controller();

    const result = await auth.callback({ code: "good", state: "st" }, pending);

    expect(result).toEqual({
      redirect: `${WEB}/`,
      session: { secret: "secret-1", maxAgeSeconds: expect.closeTo(30 * 86400, -1) as number },
    });
    expect(console.log).toHaveBeenCalledWith(
      "EVE SSO login: character 90000001, scopes: none, refresh token: no",
    );
    expect(await auth.me({ login: undefined, session: "secret-1" })).toMatchObject({
      body: {
        loginAvailable: true,
        session: { characterId: 90000001, characterName: "Test Pilot", scopes: [] },
      },
      clearSession: false,
    });
  });

  it.each<[string, Readonly<Record<string, string>>, AuthCookieValues]>([
    ["a refused code", { code: "bad", state: "st" }, pending],
    ["another state", { code: "good", state: "other" }, pending],
    ["no login cookie", { code: "good", state: "st" }, none],
    ["a broken login cookie", { code: "good", state: "st" }, { login: "st", session: undefined }],
    ["a declined login", { error: "access_denied", state: "st" }, pending],
  ])(
    "sends the browser back with login=failed after %s, and logs why",
    async (_, query, cookies) => {
      expect(await controller().callback(query, cookies)).toEqual({
        redirect: `${WEB}/?login=failed`,
        session: null,
      });
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/^EVE SSO login failed: /));
    },
  );

  it("logs CCP's error code for a declined login, but only a plain word", async () => {
    await controller().callback({ error: "access_denied", state: "st" }, pending);
    await controller().callback({ error: "<script>\nfake log line", state: "st" }, pending);

    expect(console.warn).toHaveBeenNthCalledWith(
      1,
      "EVE SSO login failed: The callback has no code (CCP returned access_denied)",
    );
    expect(console.warn).toHaveBeenNthCalledWith(
      2,
      "EVE SSO login failed: The callback has no code",
    );
  });

  it("sends the browser back with login=failed when the session store fails, and logs it", async () => {
    const broken: SessionRepository = {
      get: () => Promise.resolve(null),
      getVersioned: () => Promise.resolve(null),
      put: () => Promise.reject(new Error("database is locked")),
      putIfVersion: () => Promise.reject(new Error("database is locked")),
      delete: () => Promise.resolve(),
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await controller(true, broken).callback({ code: "good", state: "st" }, pending)).toEqual(
      {
        redirect: `${WEB}/?login=failed`,
        session: null,
      },
    );
    expect(log).toHaveBeenCalledWith(
      "EVE SSO login failed while saving the session:",
      expect.any(Error),
    );
  });

  it("says who is logged in: nobody, and clears a cookie of no session", async () => {
    const auth = controller();

    expect(await auth.me(none)).toEqual({
      body: { loginAvailable: true, session: null },
      clearSession: false,
    });
    expect((await auth.me({ login: undefined, session: "unknown" })).clearSession).toBe(true);
  });

  it("authenticates a session cookie into a CharacterId and flags stale cookies", async () => {
    const auth = controller();
    await auth.callback({ code: "good", state: "st" }, pending);

    expect(await auth.authenticate(none)).toEqual({ characterId: null, clearSession: false });
    expect(await auth.authenticate({ login: undefined, session: "secret-1" })).toEqual({
      characterId: 90000001,
      clearSession: false,
    });
    expect(await auth.authenticate({ login: undefined, session: "stale" })).toEqual({
      characterId: null,
      clearSession: true,
    });
  });

  it("resolves an ESI access token for an active session, flags stale cookies, and falls back on refresh error", async () => {
    const sampleToken: EsiAccessToken = {
      characterId: toCharacterId(90000001),
      accessToken: "access-token-secret",
      scopes: ["esi-characters.read_contacts.v1"],
    };
    const getAccessToken = vi
      .fn<EsiTokenUseCase["getAccessToken"]>()
      .mockResolvedValueOnce(sampleToken)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("EVE SSO answered 400 (invalid_grant)"));
    const auth = controller(true, fakeSessions(), { getAccessToken });
    await auth.callback({ code: "good", state: "st" }, pending);

    expect(await auth.esiToken(none)).toEqual({ token: null, clearSession: false });
    expect(await auth.esiToken({ login: undefined, session: "stale" })).toEqual({
      token: null,
      clearSession: true,
    });
    expect(await auth.esiToken({ login: undefined, session: "secret-1" })).toEqual({
      token: sampleToken,
      clearSession: false,
    });
    expect(getAccessToken).toHaveBeenCalledWith(toSessionId("id-secret-1"));

    // Session active, but EsiTokenUseCase returned null (e.g., no refresh token).
    expect(await auth.esiToken({ login: undefined, session: "secret-1" })).toEqual({
      token: null,
      clearSession: false,
    });

    // Upstream/revoked refresh failure logs warning without secrets and falls back gracefully.
    expect(await auth.esiToken({ login: undefined, session: "secret-1" })).toEqual({
      token: null,
      clearSession: false,
      refreshFailed: true,
    });
    expect(console.warn).toHaveBeenCalledWith(
      "Could not refresh ESI access token for character 90000001: EVE SSO answered 400 (invalid_grant)",
    );
  });

  it("returns null token when EsiTokenUseCase is not provided", async () => {
    const auth = controller(true);
    await auth.callback({ code: "good", state: "st" }, pending);

    expect(await auth.esiToken({ login: undefined, session: "secret-1" })).toEqual({
      token: null,
      clearSession: false,
    });
  });

  it("logs out: the session is gone", async () => {
    const auth = controller();
    await auth.callback({ code: "good", state: "st" }, pending);

    await auth.logout({ login: undefined, session: "secret-1" });
    expect((await auth.me({ login: undefined, session: "secret-1" })).body.session).toBeNull();
  });

  it("rejects a saved session while SSO is unconfigured", async () => {
    const sessions = fakeSessions();
    await controller(true, sessions).callback({ code: "good", state: "st" }, pending);
    const auth = controller(false, sessions);
    const saved = { login: undefined, session: "secret-1" };

    await expect(auth.authenticate(saved)).resolves.toEqual({
      characterId: null,
      clearSession: true,
    });
    await expect(auth.me(saved)).resolves.toEqual({
      body: { loginAvailable: false, session: null },
      clearSession: true,
    });
  });

  it("without SSO settings: login and callback are unavailable, me and logout still answer", async () => {
    const auth = controller(false);
    const unavailable = { error: { code: "unavailable", message: "SSO not configured" } };

    expect(auth.startLogin()).toEqual(unavailable);
    expect(await auth.callback({ code: "good", state: "st" }, pending)).toEqual(unavailable);
    expect((await auth.me(none)).body).toEqual({ loginAvailable: false, session: null });
    await expect(auth.logout(none)).resolves.toBeUndefined();
  });
});
