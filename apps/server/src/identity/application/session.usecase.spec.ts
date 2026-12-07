import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { startSession, type Session, type SessionId } from "../domain/session.entity";
import type { EveSso } from "./eve-sso.port";
import { sessionIdOf } from "./login.usecase";
import type { SessionRepository } from "./session-repository.port";
import { SessionUseCase } from "./session.usecase";

const session = startSession({
  id: sessionIdOf("secret-1"),
  characterId: toCharacterId(90000001),
  characterName: "Test Pilot",
  scopes: [],
  refreshToken: "refresh-1",
  createdAt: new Date("2026-12-07T12:00:00Z"),
});
const during = () => new Date("2026-12-08T00:00:00Z");
const after = () => new Date("2027-01-06T12:00:00Z"); // the end of the 30 days

function fakeSessions(): SessionRepository & { saved: Map<SessionId, Session> } {
  const saved = new Map<SessionId, Session>([[session.id, session]]);
  return {
    saved,
    get: (id) => Promise.resolve(saved.get(id) ?? null),
    put: (s) => Promise.resolve(void saved.set(s.id, s)),
    delete: (id) => Promise.resolve(void saved.delete(id)),
  };
}

function fakeSso(revoke: EveSso["revoke"]): EveSso {
  return {
    startLogin: () => ({ url: "", state: "", codeVerifier: "" }),
    exchangeCode: () => Promise.reject(new Error("not used")),
    revoke,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SessionUseCase.current", () => {
  it("finds the active session by the secret", async () => {
    const use = new SessionUseCase(fakeSessions(), null, during);

    expect(await use.current("secret-1")).toBe(session);
    expect(await use.current("other")).toBeNull();
    expect(await use.current(null)).toBeNull();
  });

  it("deletes an expired session and gives null", async () => {
    const sessions = fakeSessions();

    expect(await new SessionUseCase(sessions, null, after).current("secret-1")).toBeNull();
    expect(sessions.saved.size).toBe(0);
  });
});

describe("SessionUseCase.logOut", () => {
  it("deletes the session and revokes its refresh token", async () => {
    const sessions = fakeSessions();
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());

    await new SessionUseCase(sessions, fakeSso(revoke), during).logOut("secret-1");

    expect(sessions.saved.size).toBe(0);
    expect(revoke).toHaveBeenCalledWith("refresh-1");
  });

  it("still logs out when the revocation fails, and logs it", async () => {
    const sessions = fakeSessions();
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sso = fakeSso(() => Promise.reject(new Error("down")));

    await new SessionUseCase(sessions, sso, during).logOut("secret-1");

    expect(sessions.saved.size).toBe(0);
    expect(log).toHaveBeenCalledOnce();
  });

  it("does nothing without a session, and does not revoke without SSO", async () => {
    const sessions = fakeSessions();
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());

    await new SessionUseCase(sessions, fakeSso(revoke), during).logOut("other");
    await new SessionUseCase(sessions, fakeSso(revoke), during).logOut(null);
    expect(sessions.saved.size).toBe(1);
    expect(revoke).not.toHaveBeenCalled();

    await new SessionUseCase(sessions, null, during).logOut("secret-1");
    expect(sessions.saved.size).toBe(0);
  });
});
