import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionMetadata } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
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
} from "@yomawari/shared/domain/identity/session.entity";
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
    getMetadata: (id) => {
      const found = saved.get(id);
      return Promise.resolve(found ? createSessionMetadata(found) : null);
    },
    idsOf: () => Promise.reject(new Error("not used")),
    forgetIds: () => Promise.reject(new Error("not used")),
    takeForLogout: (id) => {
      const found = saved.get(id);
      saved.delete(id);
      return Promise.resolve(found ? () => Promise.resolve(found.refreshToken) : null);
    },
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
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringMatching(/^EVE SSO login failed \(event=sso_login_failed, reason=/),
      );
    },
  );

  it("logs only allowlisted OAuth callback error codes and never arbitrary regex-matching query values", async () => {
    await controller().callback({ error: "access_denied", state: "st" }, pending);
    await controller().callback({ error: "synthetic_secret_sentinel", state: "st" }, pending);
    await controller().callback({ error: "<script>\nfake log line", state: "st" }, pending);

    expect(console.warn).toHaveBeenNthCalledWith(
      1,
      "EVE SSO login failed (event=sso_login_failed, reason=missing_code, oauth_error=access_denied)",
    );
    expect(console.warn).toHaveBeenNthCalledWith(
      2,
      "EVE SSO login failed (event=sso_login_failed, reason=missing_code)",
    );
    expect(console.warn).toHaveBeenNthCalledWith(
      3,
      "EVE SSO login failed (event=sso_login_failed, reason=missing_code)",
    );
    const serialized = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(serialized).not.toContain("synthetic_secret_sentinel");
    expect(serialized).not.toContain("<script>");
  });

  it("never logs raw exchange errors, query codes/states, or cookies on SSO callback failure", async () => {
    const sentinelSso: EveSso = {
      ...sso,
      exchangeCode: () => Promise.reject(new Error("SENTINEL_EXCHANGE_ERR_555")),
    };
    const sessions = fakeSessions();
    const secrets = fakeSecrets();
    const auth = new AuthController(
      new LoginUseCase(sentinelSso, sessions, secrets),
      new SessionUseCase(sessions, secrets, sentinelSso),
      WEB,
    );

    const result = await auth.callback(
      {
        code: "SENTINEL_CODE_666",
        state: "st",
        error: "synthetic_provider_error_sentinel",
      },
      { login: "st.SENTINEL_VERIFIER_777", session: "SENTINEL_OLD_SESSION_888" },
    );

    expect(result).toEqual({ redirect: `${WEB}/?login=failed`, session: null });
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      "EVE SSO login failed (event=sso_login_failed, reason=code_exchange_failed)",
    );
    const serialized = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(serialized).not.toContain("SENTINEL_EXCHANGE_ERR_555");
    expect(serialized).not.toContain("SENTINEL_CODE_666");
    expect(serialized).not.toContain("SENTINEL_VERIFIER_777");
    expect(serialized).not.toContain("SENTINEL_OLD_SESSION_888");
    expect(serialized).not.toContain("synthetic_provider_error_sentinel");
  });

  it("sends the browser back with login=failed when the session store fails, logging only a fixed reason", async () => {
    const broken: SessionRepository = {
      getMetadata: () => Promise.resolve(null),
      idsOf: () => Promise.reject(new Error("not used")),
      forgetIds: () => Promise.reject(new Error("not used")),
      takeForLogout: () => Promise.resolve(null),
      get: () => Promise.resolve(null),
      getVersioned: () => Promise.resolve(null),
      put: () => Promise.reject(new Error("SENTINEL_DB_LOCKED_999")),
      putIfVersion: () => Promise.reject(new Error("SENTINEL_DB_LOCKED_999")),
      delete: () => Promise.resolve(),
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await controller(true, broken).callback({ code: "good", state: "st" }, pending)).toEqual(
      {
        redirect: `${WEB}/?login=failed`,
        session: null,
      },
    );
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "EVE SSO login failed (event=sso_login_failed, reason=session_save_failed)",
    );
    const args = log.mock.calls[0] ?? [];
    for (const arg of args) {
      expect(arg).not.toBeInstanceOf(Error);
    }
    expect(JSON.stringify(args)).not.toContain("SENTINEL_DB_LOCKED_999");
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
      .mockRejectedValueOnce(new Error("SENTINEL_REFRESH_ERR_12345"));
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

    // Upstream/revoked refresh failure logs fixed diagnostic metadata without raw errors or secrets.
    expect(await auth.esiToken({ login: undefined, session: "secret-1" })).toEqual({
      token: null,
      clearSession: false,
      refreshFailed: true,
    });
    expect(console.warn).toHaveBeenCalledWith(
      "EVE SSO access token refresh failed (event=esi_token_refresh_failed, reason=refresh_failed, characterId=90000001)",
    );
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      "SENTINEL_REFRESH_ERR_12345",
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
