import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  startSession,
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/domain/identity/session.entity";
import type { EveSso } from "./eve-sso.port";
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

    expect(await use.current("secret-1")).toEqual(session("refresh-1"));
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

  it("still logs out when the revocation fails, and logs it", async () => {
    const sessions = fakeSessions();
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sso = fakeSso(() => Promise.reject(new TypeError("fetch failed")));

    await new SessionUseCase(sessions, secrets, sso, null, during).logOut("secret-1");

    expect(sessions.saved.size).toBe(0);
    expect(log).toHaveBeenCalledWith(
      "Could not revoke the refresh token at EVE SSO:",
      expect.any(TypeError),
    );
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
