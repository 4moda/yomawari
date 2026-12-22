import { describe, expect, it, vi } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { LocalAccountSelection } from "../../application/identity/local-account-session.usecase";
import { createLocalAccountAuthController } from "./local-account-auth.controller";

const WEB_URL = "http://127.0.0.1:4173";
const SESSION_1 = toSessionId("id-s1");
const A = toCharacterId(101);

function selection(overrides: Partial<LocalAccountSelection> = {}): LocalAccountSelection {
  return {
    accountId: toAccountId("acct-a"),
    sessionId: SESSION_1,
    characterId: A,
    characterName: "Synthetic A",
    scopes: ["read_location"],
    generation: 2,
    createdAtMs: Date.UTC(2026, 0, 1),
    expiresAtMs: Date.UTC(2026, 0, 2),
    ...overrides,
  };
}

function makeController(
  capabilities: Parameters<typeof createLocalAccountAuthController>[0]["capabilities"] = {},
  initial: LocalAccountSelection | null = selection(),
) {
  let currentSelection = initial;
  const session = {
    startLogin: vi.fn(() => ({
      url: "https://sso.example.test/?state=st1",
      state: "st1",
      codeVerifier: "pkce-1",
    })),
    completeLogin: vi.fn(() =>
      Promise.resolve<{ readonly secret: string; readonly maxAgeSeconds: number } | null>({
        secret: "s2",
        maxAgeSeconds: 3600,
      }),
    ),
    current: vi.fn((secret: string | null | undefined) =>
      Promise.resolve(secret === "s1" ? currentSelection : null),
    ),
    revokeSession: vi.fn(() => Promise.resolve()),
    revokeById: vi.fn(() => Promise.resolve()),
    hasBinding: vi.fn(() => Promise.resolve(true)),
    readRoster: vi.fn(() =>
      Promise.resolve({
        activeCharacterId: A,
        characters: [{ characterId: A, characterName: "Synthetic A" }],
      }),
    ),
  };
  const addCharacter = {
    start: vi.fn(() =>
      Promise.resolve<{ readonly kind: "redirect"; readonly url: string }>({
        kind: "redirect",
        url: "https://sso.example.test/?state=add.1",
      }),
    ),
    finish: vi.fn(() => Promise.resolve<"linked">("linked")),
  };
  const created = createLocalAccountAuthController({
    webUrl: WEB_URL,
    capabilities,
    session,
    addCharacter,
  });
  return {
    ...created,
    session,
    addCharacter,
    setSelection(next: LocalAccountSelection | null) {
      currentSelection = next;
    },
  };
}

describe("createLocalAccountAuthController", () => {
  it("formats login start, callback success, failure, and thrown errors", async () => {
    const h = makeController();
    expect(h.auth.startLogin()).toEqual({
      redirect: "https://sso.example.test/?state=st1",
      loginCookie: "st1.pkce-1",
    });

    expect(
      await h.auth.callback({ code: "ok", state: "st1" }, { login: "st1.pkce-1", session: "s1" }),
    ).toEqual({
      redirect: WEB_URL + "/",
      session: { secret: "s2", maxAgeSeconds: 3600 },
    });

    h.session.completeLogin.mockResolvedValueOnce(null);
    expect(
      await h.auth.callback({ code: "bad", state: "st1" }, { login: "st1.pkce-1", session: "s1" }),
    ).toEqual({
      redirect: WEB_URL + "/?login=failed",
      session: null,
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      h.session.completeLogin.mockRejectedValueOnce(new Error("seed failed"));
      expect(
        await h.auth.callback({ code: "ok", state: "st1" }, { login: "st1.pkce-1", session: "s1" }),
      ).toEqual({
        redirect: WEB_URL + "/?login=failed",
        session: null,
      });
      expect(warn).toHaveBeenCalledWith(
        "Local switch fixture login failed (event=account_session_seed_failed)",
      );
    } finally {
      warn.mockRestore();
    }

    h.session.completeLogin.mockResolvedValueOnce(null);
    expect(
      await h.auth.callback({ code: "ok", state: "st1" }, { login: "a.b.c", session: "s1" }),
    ).toEqual({
      redirect: WEB_URL + "/?login=failed",
      session: null,
    });
    expect(h.session.completeLogin).toHaveBeenLastCalledWith({
      code: "ok",
      state: "st1",
      pending: null,
      oldSessionSecret: "s1",
    });
  });

  it("revokes sessions on logout", async () => {
    const h = makeController();
    await h.auth.logout({ login: undefined, session: "s1" });
    expect(h.session.revokeSession).toHaveBeenCalledWith("s1");
  });

  it("includes enabled capability flags only for active sessions and clears stale cookies", async () => {
    const h = makeController({
      sharedSettingsAvailable: true,
      characterAnsiblexAvailable: true,
    });

    expect(await h.auth.me({ login: undefined, session: "s1" })).toEqual({
      body: {
        loginAvailable: true,
        rosterAvailable: true,
        selectionGeneration: 2,
        sharedSettingsAvailable: true,
        characterAnsiblexAvailable: true,
        session: {
          characterId: A,
          characterName: "Synthetic A",
          scopes: ["read_location"],
          createdAt: "2026-01-01T00:00:00.000Z",
          expiresAt: "2026-01-02T00:00:00.000Z",
        },
      },
      clearSession: false,
    });

    h.setSelection(null);
    expect(await h.auth.me({ login: undefined, session: "s1" })).toEqual({
      body: { loginAvailable: true, session: null },
      clearSession: true,
    });
    expect(await h.auth.authenticate({ login: undefined, session: "s1" })).toEqual({
      characterId: null,
      clearSession: true,
    });
    expect(await h.auth.authenticate({ login: undefined, session: undefined })).toEqual({
      characterId: null,
      clearSession: false,
    });
  });

  it("wires roster actions and rejects legacy binding", async () => {
    const h = makeController();
    expect(h.roster.redirectAfterAdd(true)).toBe(WEB_URL + "/");
    expect(h.roster.redirectAfterAdd(false)).toBe(WEB_URL + "/?addCharacter=failed");
    await expect(
      h.roster.bindVerifiedSession(
        {
          id: SESSION_1,
          characterId: A,
          characterName: "Synthetic A",
          scopes: [],
          createdAt: new Date(0),
          expiresAt: new Date(1000),
        },
        "owner-a",
      ),
    ).rejects.toThrow("Legacy session binding disabled.");

    expect(await h.roster.start("s1", "add")).toEqual({
      kind: "redirect",
      url: "https://sso.example.test/?state=add.1",
    });
    expect(await h.roster.start(null, "add")).toEqual({ kind: "sessionEnded" });
    expect(await h.roster.finish("s1", { code: "c", state: "add.1" })).toBe("linked");
    expect(await h.roster.finish(null, { code: "c", state: "add.1" })).toBe("sessionEnded");
    expect(await h.roster.roster("s1")).toEqual({
      activeCharacterId: A,
      characters: [{ characterId: A, characterName: "Synthetic A" }],
    });
    expect(
      await h.roster.hasBinding({
        id: SESSION_1,
        characterId: A,
        characterName: "Synthetic A",
        scopes: [],
        createdAt: new Date(0),
        expiresAt: new Date(1000),
      }),
    ).toBe(true);
    expect(h.session.hasBinding).toHaveBeenCalledWith(SESSION_1);
    await h.roster.revoke(SESSION_1);
    expect(h.session.revokeById).toHaveBeenCalledWith(SESSION_1);
  });
});
