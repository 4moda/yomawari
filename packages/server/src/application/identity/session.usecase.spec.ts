import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionMetadata } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  startSession,
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import { SsoInvalidGrantError, type EveSso } from "./eve-sso.port";
import type { SessionRepository } from "./session-repository.port";
import type { SessionSecrets } from "./session-secrets.port";
import { SessionUseCase } from "./session.usecase";

/** Keys a secret as "id-<secret>". */
const secrets: SessionSecrets = {
  newSecret: () => "not used",
  idOf: (secret) => toSessionId(`id-${secret}`),
};

function session(refreshToken: string | null): Session {
  return startSession({
    id: secrets.idOf("secret-1"),
    characterId: toCharacterId(90000001),
    characterName: "Test Pilot",
    scopes: [],
    refreshToken,
    createdAt: new Date("2026-12-07T12:00:00Z"),
  });
}
const during = () => new Date("2026-12-08T00:00:00Z");
const after = () => new Date("2027-01-06T12:00:00Z"); // the end of the 30 days

function fakeSessions(
  saved = session("refresh-1"),
): SessionRepository & { saved: Map<SessionId, Session> } {
  const sessions = new Map<SessionId, Session>([[saved.id, saved]]);
  const versions = new Map<SessionId, number>([[saved.id, 1]]);
  return {
    saved: sessions,
    getMetadata: (id) => {
      const found = sessions.get(id);
      return Promise.resolve(found ? createSessionMetadata(found) : null);
    },
    idsOf: () => Promise.reject(new Error("not used")),
    forgetIds: () => Promise.reject(new Error("not used")),
    takeForLogout: (id) => {
      const found = sessions.get(id);
      sessions.delete(id);
      versions.delete(id);
      return Promise.resolve(found ? () => Promise.resolve(found.refreshToken) : null);
    },
    get: (id) => Promise.resolve(sessions.get(id) ?? null),
    getVersioned: (id) => {
      const found = sessions.get(id);
      const version = versions.get(id);
      return Promise.resolve(
        found !== undefined && version !== undefined ? { session: found, version } : null,
      );
    },
    put: (s) => {
      sessions.set(s.id, s);
      versions.set(s.id, (versions.get(s.id) ?? 0) + 1);
      return Promise.resolve();
    },
    putIfVersion: (s, expectedVersion) => {
      if (!sessions.has(s.id) || versions.get(s.id) !== expectedVersion) {
        return Promise.resolve({ kind: "conflict" });
      }
      const version = expectedVersion + 1;
      sessions.set(s.id, s);
      versions.set(s.id, version);
      return Promise.resolve({ kind: "updated", version });
    },
    delete: (id) => {
      sessions.delete(id);
      versions.delete(id);
      return Promise.resolve();
    },
  };
}

function fakeSso(revoke: EveSso["revoke"]): EveSso {
  return {
    startLogin: () => ({ url: "", state: "", codeVerifier: "" }),
    exchangeCode: () => Promise.reject(new Error("not used")),
    refresh: () => Promise.reject(new Error("not used")),
    revoke,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SessionUseCase.current", () => {
  it("finds the active session by the secret", async () => {
    const use = new SessionUseCase(fakeSessions(), secrets, null, null, during);

    expect(await use.current("secret-1")).toEqual(createSessionMetadata(session("refresh-1")));
    expect(await use.current("other")).toBeNull();
    expect(await use.current(null)).toBeNull();
  });

  it("deletes an expired session, evicts its cached ESI token, and gives null", async () => {
    const sessions = fakeSessions();
    const evict = vi.fn();

    expect(
      await new SessionUseCase(sessions, secrets, null, { evict }, after).current("secret-1"),
    ).toBeNull();
    expect(sessions.saved.size).toBe(0);
    expect(evict).toHaveBeenCalledWith(secrets.idOf("secret-1"));
  });
});

describe("SessionUseCase.logOut", () => {
  it("closes the session before a failed credential read and still completes logout", async () => {
    const sessions = fakeSessions();
    const read = vi.fn(() => Promise.reject(new Error("private KMS material")));
    const take = sessions.takeForLogout.bind(sessions);
    vi.spyOn(sessions, "takeForLogout").mockImplementation(async (id) => {
      await take(id);
      return read;
    });
    const onEnd = vi.fn(() => {
      expect(sessions.saved.size).toBe(0);
      expect(read).not.toHaveBeenCalled();
    });
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await new SessionUseCase(sessions, secrets, fakeSso(revoke), null, during).logOut(
      "secret-1",
      onEnd,
    );
    expect(onEnd).toHaveBeenCalledWith(secrets.idOf("secret-1"));
    expect(read).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual([
      [
        "EVE SSO refresh token revocation failed (event=sso_token_revoke_failed, reason=token_unavailable)",
      ],
    ]);
  });

  it("awaits cloud cleanup only for the deleted session even if cleanup fails", async () => {
    const sessions = fakeSessions();
    const revoke = vi.fn<EveSso["revoke"]>().mockResolvedValue(undefined);
    const observed: { exists: boolean; revoked: boolean }[] = [];
    const cleanup = vi.fn((id: SessionId) => {
      observed.push({ exists: sessions.saved.has(id), revoked: revoke.mock.calls.length > 0 });
      return Promise.reject(new Error("Synthetic socket error"));
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const usecase = new SessionUseCase(sessions, secrets, fakeSso(revoke), null, during);
    await usecase.logOut("other", undefined, cleanup);
    expect(cleanup).not.toHaveBeenCalled();
    await usecase.logOut("secret-1", undefined, cleanup);
    await usecase.logOut("secret-1", undefined, cleanup);
    expect(cleanup).toHaveBeenCalledExactlyOnceWith(secrets.idOf("secret-1"));
    expect(observed).toEqual([{ exists: false, revoked: false }]);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("refresh-1");
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Post-logout cleanup failed (event=session_cleanup_failed)",
    );
  });

  it("propagates an actual deletion failure without closing the session or revoking", async () => {
    const sessions = fakeSessions();
    vi.spyOn(sessions, "takeForLogout").mockRejectedValue(new Error("delete failed"));
    const onEnd = vi.fn();
    const cleanup = vi.fn<() => Promise<void>>();
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());
    await expect(
      new SessionUseCase(sessions, secrets, fakeSso(revoke), null, during).logOut(
        "secret-1",
        onEnd,
        cleanup,
      ),
    ).rejects.toThrow("delete failed");
    expect(sessions.saved.size).toBe(1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("deletes the session, evicts its cached ESI token, and revokes its refresh token", async () => {
    const sessions = fakeSessions();
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());
    const evict = vi.fn();

    await new SessionUseCase(sessions, secrets, fakeSso(revoke), { evict }, during).logOut(
      "secret-1",
    );

    expect(sessions.saved.size).toBe(0);
    expect(evict).toHaveBeenCalledWith(secrets.idOf("secret-1"));
    expect(revoke).toHaveBeenCalledWith("refresh-1");
  });

  it("does not revoke a session without a refresh token (login only)", async () => {
    const sessions = fakeSessions(session(null));
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());

    await new SessionUseCase(sessions, secrets, fakeSso(revoke), null, during).logOut("secret-1");

    expect(sessions.saved.size).toBe(0);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("still logs out when the revocation fails, logging fixed diagnostic metadata without raw errors or tokens", async () => {
    const refreshTokenSentinel = "SENTINEL_LOGOUT_REFRESH_TOKEN_111";
    const errorMessageSentinel = "SENTINEL_REVOKE_ERR_222";
    const sessions = fakeSessions(session(refreshTokenSentinel));
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sso = fakeSso(() =>
      Promise.reject(new TypeError(`${errorMessageSentinel} token=${refreshTokenSentinel}`)),
    );

    await new SessionUseCase(sessions, secrets, sso, null, during).logOut("secret-1");

    expect(sessions.saved.size).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    const args = log.mock.calls[0] ?? [];
    expect(args).toEqual([
      "EVE SSO refresh token revocation failed (event=sso_token_revoke_failed, reason=revoke_failed)",
    ]);
    for (const arg of args) {
      expect(arg).not.toBeInstanceOf(Error);
    }
    const serialized = JSON.stringify(args);
    expect(serialized).not.toContain(errorMessageSentinel);
    expect(serialized).not.toContain(refreshTokenSentinel);
  });

  it("logs invalid_grant reason without raw error details when revocation returns SsoInvalidGrantError", async () => {
    const sessions = fakeSessions(session("SENTINEL_REVOKED_TOKEN_333"));
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sso = fakeSso(() =>
      Promise.reject(new SsoInvalidGrantError("SENTINEL_REVOKE_GRANT_MSG_444")),
    );

    await new SessionUseCase(sessions, secrets, sso, null, during).logOut("secret-1");

    expect(sessions.saved.size).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "EVE SSO refresh token revocation failed (event=sso_token_revoke_failed, reason=invalid_grant)",
    );
    const serialized = JSON.stringify(log.mock.calls);
    expect(serialized).not.toContain("SENTINEL_REVOKED_TOKEN_333");
    expect(serialized).not.toContain("SENTINEL_REVOKE_GRANT_MSG_444");
  });

  it("does nothing without a session, and does not revoke without SSO", async () => {
    const sessions = fakeSessions();
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());

    await new SessionUseCase(sessions, secrets, fakeSso(revoke), null, during).logOut("other");
    await new SessionUseCase(sessions, secrets, fakeSso(revoke), null, during).logOut(null);
    expect(sessions.saved.size).toBe(1);
    expect(revoke).not.toHaveBeenCalled();

    await new SessionUseCase(sessions, secrets, null, null, during).logOut("secret-1");
    expect(sessions.saved.size).toBe(0);
  });
});
