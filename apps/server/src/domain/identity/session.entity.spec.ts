import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import {
  createSession,
  InvalidSessionError,
  isSessionActive,
  SESSION_LIFETIME_DAYS,
  startSession,
  toSessionId,
  type Session,
} from "./session.entity";

const login = new Date("2026-12-07T12:00:00Z");

function props(overrides: Partial<Session> = {}): Session {
  return {
    id: toSessionId("a1b2"),
    characterId: toCharacterId(90000001),
    characterName: "Test Pilot",
    refreshToken: "refresh-1",
    scopes: ["esi-location.read_location.v1"],
    createdAt: login,
    expiresAt: new Date("2026-12-08T12:00:00Z"),
    ...overrides,
  };
}

describe("toSessionId", () => {
  it("accepts a non-empty string and rejects an empty one", () => {
    expect(toSessionId("a1b2")).toBe("a1b2");
    expect(() => toSessionId("")).toThrow(RangeError);
  });
});

describe("createSession", () => {
  it("returns a frozen copy that later changes to the input do not reach", () => {
    const input = props();
    const scopes = [...input.scopes];
    const session = createSession({ ...input, scopes });
    scopes.push("other");
    input.expiresAt.setTime(0);

    expect(session).toEqual({ ...props(), expiresAt: new Date("2026-12-08T12:00:00Z") });
    expect(Object.isFrozen(session)).toBe(true);
    expect(Object.isFrozen(session.scopes)).toBe(true);
  });

  it("keeps only the session's own fields", () => {
    const input = { ...props(), accessToken: "not kept" };

    expect(createSession(input)).not.toHaveProperty("accessToken");
  });

  it("allows no scopes and no refresh token (login only)", () => {
    const session = createSession(props({ scopes: [], refreshToken: null }));

    expect(session.scopes).toEqual([]);
    expect(session.refreshToken).toBeNull();
  });

  it.each<[string, Partial<Session>]>([
    ["a blank name", { characterName: " " }],
    ["an empty refresh token", { refreshToken: "" }],
    ["an empty scope", { scopes: [""] }],
    ["a scope with a space", { scopes: ["a b"] }],
    ["a repeated scope", { scopes: ["a", "a"] }],
    ["an end at the start", { expiresAt: login }],
    ["an end before the start", { expiresAt: new Date("2026-12-01T00:00:00Z") }],
    ["an invalid start", { createdAt: new Date(Number.NaN) }],
  ])("rejects %s", (_, overrides) => {
    expect(() => createSession(props(overrides))).toThrow(InvalidSessionError);
  });
});

describe("startSession", () => {
  it(`ends ${String(SESSION_LIFETIME_DAYS)} days after the login`, () => {
    // The given end is ignored: startSession sets its own.
    expect(startSession(props()).expiresAt).toEqual(new Date("2027-01-06T12:00:00Z"));
  });
});

describe("isSessionActive", () => {
  const session = createSession(props());

  it("is active until the end and not from the end on", () => {
    expect(isSessionActive(session, new Date("2026-12-08T11:59:59.999Z"))).toBe(true);
    expect(isSessionActive(session, new Date("2026-12-08T12:00:00Z"))).toBe(false);
  });
});
