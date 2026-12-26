import { describe, expect, it } from "vitest";
import { createSessionMetadata } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SessionRepository } from "../../application/identity/session-repository.port";
import type { SessionSecrets } from "../../application/identity/session-secrets.port";
import { SessionUseCase } from "../../application/identity/session.usecase";
import type { SettingsRepository } from "../../application/identity/settings-repository.port";
import { SettingsUseCase } from "../../application/identity/settings.usecase";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  startSession,
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import type { Settings } from "@yomawari/shared/domain/identity/settings.entity";
import { SettingsController } from "./settings.controller";

const secrets: SessionSecrets = {
  newSecret: () => "not used",
  idOf: (secret) => toSessionId(`id-${secret}`),
};

const loginTime = new Date("2026-12-07T12:00:00Z");
const during = () => new Date("2026-12-08T12:00:00Z");
const afterExpiry = () => new Date("2027-01-06T12:00:00Z");

function setup(now: () => Date = during) {
  const sessionMap = new Map<SessionId, Session>();
  const active = startSession({
    id: secrets.idOf("secret-1"),
    characterId: toCharacterId(90000001),
    characterName: "Test Pilot",
    scopes: [],
    refreshToken: null,
    createdAt: loginTime,
  });
  sessionMap.set(active.id, active);

  const sessionRepo: SessionRepository = {
    getMetadata: (id) => {
      const found = sessionMap.get(id);
      return Promise.resolve(found ? createSessionMetadata(found) : null);
    },
    idsOf: () => Promise.reject(new Error("not used")),
    forgetIds: () => Promise.reject(new Error("not used")),
    takeForLogout: (id) => {
      const found = sessionMap.get(id);
      sessionMap.delete(id);
      return Promise.resolve(found ? () => Promise.resolve(found.refreshToken) : null);
    },
    get: (id) => Promise.resolve(sessionMap.get(id) ?? null),
    getVersioned: (id) => {
      const found = sessionMap.get(id);
      return Promise.resolve(found === undefined ? null : { session: found, version: 1 });
    },
    put: (session) => Promise.resolve(void sessionMap.set(session.id, session)),
    putIfVersion: (session, expectedVersion) => {
      if (!sessionMap.has(session.id) || expectedVersion !== 1) {
        return Promise.resolve({ kind: "conflict" });
      }
      sessionMap.set(session.id, session);
      return Promise.resolve({ kind: "updated", version: 2 });
    },
    delete: (id) => Promise.resolve(void sessionMap.delete(id)),
  };
  const settingsMap = new Map<OwnerId, Settings>();
  const settingsRepo: SettingsRepository = {
    get: (ownerId) => Promise.resolve(settingsMap.get(ownerId) ?? null),
    put: (settings) => Promise.resolve(void settingsMap.set(settings.ownerId, settings)),
    delete: (ownerId) => Promise.resolve(void settingsMap.delete(ownerId)),
  };

  return {
    sessionMap,
    settingsMap,
    controller: new SettingsController(
      new SessionUseCase(sessionRepo, secrets, null, null, null, now),
      new SettingsUseCase(settingsRepo),
    ),
  };
}

describe("SettingsController", () => {
  it("returns default settings for a logged-in character, then updates and reads them back", async () => {
    const { controller } = setup();

    expect(await controller.get({ session: "secret-1" })).toEqual({
      body: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
      clearSession: false,
    });

    const updated = await controller.update(
      { session: "secret-1" },
      {
        intelChannels: ["  Delve Intel  ", "Querious Intel"],
        watchRange: 6,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    );
    expect(updated).toEqual({
      body: {
        intelChannels: ["Delve Intel", "Querious Intel"],
        watchRange: 6,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
      clearSession: false,
    });
    expect(await controller.get({ session: "secret-1" })).toEqual(updated);
  });

  it("returns unauthorized without clearing when there is no session cookie", async () => {
    const { controller } = setup();

    expect(await controller.get({ session: undefined })).toEqual({
      body: { error: { code: "unauthorized", message: "Login required" } },
      clearSession: false,
    });
    expect(await controller.update({ session: undefined }, {})).toEqual({
      body: { error: { code: "unauthorized", message: "Login required" } },
      clearSession: false,
    });
  });

  it("returns unauthorized, deletes an expired session, and asks to clear its cookie", async () => {
    const { controller, sessionMap } = setup(afterExpiry);

    const got = await controller.get({ session: "secret-1" });
    expect(got).toEqual({
      body: { error: { code: "unauthorized", message: "Login required" } },
      clearSession: true,
    });
    expect(sessionMap.size).toBe(0);

    const updated = await controller.update(
      { session: "unknown" },
      {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    );
    expect(updated).toEqual({
      body: { error: { code: "unauthorized", message: "Login required" } },
      clearSession: true,
    });
  });

  it.each<[string, unknown]>([
    ["undefined", undefined],
    ["null", null],
    ["an array", []],
    ["a string", "hello"],
    [
      "non-array intelChannels",
      {
        intelChannels: "Delve",
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "non-string channel entry",
      {
        intelChannels: [123],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "string watchRange",
      {
        intelChannels: [],
        watchRange: "2",
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "non-string theme",
      {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: 1,
      },
    ],
    [
      "a theme that is not a choice",
      {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "blue",
      },
    ],
    ["missing reportMinutes", { intelChannels: [], watchRange: 2, locale: "en" }],
    [
      "a reportMinutes that is not a choice",
      {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 7,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "non-string locale",
      {
        intelChannels: [],
        watchRange: 2,
        locale: 1,
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
  ])("returns badRequest when the body has invalid shape (%s)", async (_, body) => {
    const { controller } = setup();

    const result = await controller.update({ session: "secret-1" }, body);

    expect(result.clearSession).toBe(false);
    expect(result.body).toMatchObject({ error: { code: "badRequest" } });
  });

  it.each<[string, unknown]>([
    [
      "duplicate channels",
      {
        intelChannels: ["Delve", "delve"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "control char in channel",
      {
        intelChannels: ["Delve\nIntel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "watchRange out of bounds",
      {
        intelChannels: [],
        watchRange: 11,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "non-integer watchRange",
      {
        intelChannels: [],
        watchRange: 1.5,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
    [
      "unsupported locale",
      {
        intelChannels: [],
        watchRange: 2,
        locale: "ja",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    ],
  ])("returns badRequest for domain rule violations (%s)", async (_, body) => {
    const { controller } = setup();

    const result = await controller.update({ session: "secret-1" }, body);

    expect(result.clearSession).toBe(false);
    expect(result.body).toMatchObject({ error: { code: "badRequest" } });
  });
});
