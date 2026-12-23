import { describe, expect, it, vi } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { AUTO_ANSIBLEX_MEMBERS_MAX } from "@yomawari/shared/jump-bridges";
import type { CharacterAnsiblexEvidence } from "@yomawari/shared/auth";
import type { AccountGrantKey } from "./account-grant-repository.port";
import type { EveSso } from "./eve-sso.port";
import {
  createLocalAccountSession,
  MAX_ONLINE_ROSTER,
  type LocalAccountSelection,
  type LocalAccountSessionStore,
} from "./local-account-session.usecase";
import type { SessionSecrets } from "./session-secrets.port";

const ACCOUNT_A = toAccountId("acct-a");
const SESSION_1 = toSessionId("id-s1");
const SESSION_2 = toSessionId("id-s2");
const A = toCharacterId(101);
const B = toCharacterId(102);
const WEST = toSystemId(30_000_011);
const EAST = toSystemId(30_000_012);

function selection(overrides: Partial<LocalAccountSelection> = {}): LocalAccountSelection {
  return {
    accountId: ACCOUNT_A,
    sessionId: SESSION_1,
    characterId: A,
    characterName: "Synthetic A",
    scopes: ["read_location", "read_online"],
    generation: 0,
    createdAtMs: 1_000,
    expiresAtMs: 100_000,
    ...overrides,
  };
}

function makeFixture(characterIds = [A, B]) {
  let currentSelection: LocalAccountSelection | null = selection();
  const sso: Pick<EveSso, "startLogin" | "exchangeCode"> = {
    startLogin: vi.fn(() => ({
      url: "https://sso.example.test/?state=st1",
      state: "st1",
      codeVerifier: "pkce-1",
    })),
    exchangeCode: vi.fn((code, verifier) => {
      if (code === "good" && verifier === "pkce-1") {
        return Promise.resolve({
          characterId: A,
          characterName: "Synthetic A",
          characterOwnerHash: "owner-a",
          scopes: ["read_location"],
          refreshToken: "fake-refresh-a",
        });
      }
      return Promise.reject(new Error("invalid_grant"));
    }),
  };
  let nextSecret = 0;
  const secrets: SessionSecrets = {
    newSecret: () => `s${String(++nextSecret)}`,
    idOf: (secret) => toSessionId(`id-${secret}`),
  };
  const seedSelection = vi.fn<LocalAccountSessionStore["seedSelection"]>(() => Promise.resolve());
  const revokeSelection = vi.fn<LocalAccountSessionStore["revokeSelection"]>(() =>
    Promise.resolve(),
  );
  const select = vi.fn<LocalAccountSessionStore["select"]>(() => Promise.resolve("selected"));
  const accountOf = vi.fn<LocalAccountSessionStore["accountOf"]>(() => Promise.resolve(ACCOUNT_A));
  const memberName = vi.fn<LocalAccountSessionStore["memberName"]>((_accountId, characterId) =>
    Promise.resolve(characterId === A ? "Synthetic A" : "Synthetic B"),
  );
  const store: LocalAccountSessionStore = {
    selection: vi.fn<LocalAccountSessionStore["selection"]>((id) =>
      Promise.resolve(currentSelection?.sessionId === id ? currentSelection : null),
    ),
    isSelectionCurrent: vi.fn<LocalAccountSessionStore["isSelectionCurrent"]>((expected) =>
      Promise.resolve(
        currentSelection !== null &&
          currentSelection.sessionId === expected.sessionId &&
          currentSelection.characterId === expected.characterId &&
          currentSelection.generation === expected.generation,
      ),
    ),
    seedSelection,
    revokeSelection,
    select,
    accountOf,
    memberName,
    isGrantAuthorized: vi.fn<LocalAccountSessionStore["isGrantAuthorized"]>(() =>
      Promise.resolve(true),
    ),
  };
  const getAccount = vi.fn(() =>
    Promise.resolve<{ id: typeof ACCOUNT_A; characterIds: typeof characterIds } | null>({
      id: ACCOUNT_A,
      characterIds,
    }),
  );
  const accounts = { get: getAccount };
  const grantMetadata = vi.fn<
    (key: AccountGrantKey) => Promise<{ revision: string; scopes: readonly string[] } | null>
  >(() =>
    Promise.resolve({
      revision: "rev-1",
      scopes: ["read_location", "read_online"],
    }),
  );
  const grants = { metadata: grantMetadata };
  const initializeAccount = vi.fn(() => undefined);
  const usecase = createLocalAccountSession({
    sso,
    secrets,
    store,
    accounts,
    grants,
    initializeAccount,
  });
  return {
    usecase,
    sso,
    secrets,
    seedSelection,
    revokeSelection,
    select,
    accountOf,
    memberName,
    getAccount,
    grantMetadata,
    initializeAccount,
    setSelection(next: LocalAccountSelection | null) {
      currentSelection = next;
    },
  };
}

describe("createLocalAccountSession", () => {
  it("delegates login start, redeems verified logins, and returns null on invalid callback", async () => {
    const f = makeFixture();
    expect(f.usecase.startLogin()).toEqual({
      url: "https://sso.example.test/?state=st1",
      state: "st1",
      codeVerifier: "pkce-1",
    });

    const bad = await f.usecase.completeLogin({
      code: "bad",
      state: "st1",
      pending: { state: "st1", codeVerifier: "pkce-1" },
      oldSessionSecret: "old",
    });
    expect(bad).toBeNull();
    expect(f.seedSelection).not.toHaveBeenCalled();

    const ok = await f.usecase.completeLogin({
      code: "good",
      state: "st1",
      pending: { state: "st1", codeVerifier: "pkce-1" },
      oldSessionSecret: "old",
    });
    expect(ok).toMatchObject({ secret: "s1" });
    expect(ok?.maxAgeSeconds).toBeGreaterThan(0);
    expect(f.seedSelection).toHaveBeenCalledOnce();
    const seedCall = f.seedSelection.mock.calls[0];
    expect(seedCall?.[1]).toBe("owner-a");
    expect(seedCall?.[2]).toBe(toSessionId("id-old"));
    expect(seedCall?.[3]).toBe(f.initializeAccount);
  });

  it("checks same-account session identity and delegates selection and revocation", async () => {
    const f = makeFixture();
    const first = selection({ generation: 0, characterId: A });
    const switched = selection({ generation: 1, characterId: B });
    const otherSession = selection({ sessionId: SESSION_2 });
    const otherAccount = selection({ accountId: toAccountId("acct-b") });

    expect(f.usecase.isSameAccountSession(first, switched)).toBe(true);
    expect(f.usecase.isSameAccountSession(first, otherSession)).toBe(false);
    expect(f.usecase.isSameAccountSession(first, otherAccount)).toBe(false);

    expect(await f.usecase.current(undefined)).toBeNull();
    expect(await f.usecase.current("s1")).toEqual(first);
    expect(await f.usecase.hasBinding(SESSION_1)).toBe(true);
    expect(await f.usecase.hasBinding(SESSION_2)).toBe(false);

    expect(await f.usecase.selectCharacter(first, B, 0)).toBe("selected");
    expect(f.select).toHaveBeenCalledWith(SESSION_1, B, 0);

    await f.usecase.revokeSession(undefined);
    expect(f.revokeSelection).not.toHaveBeenCalled();
    await f.usecase.revokeSession("s1");
    expect(f.revokeSelection).toHaveBeenCalledWith(SESSION_1);
    await f.usecase.revokeById(SESSION_2);
    expect(f.revokeSelection).toHaveBeenCalledWith(SESSION_2);
  });

  it("reads the roster and returns null when selection changes mid-read", async () => {
    const f = makeFixture();
    expect(await f.usecase.readRoster("s1")).toEqual({
      activeCharacterId: A,
      characters: [
        { characterId: A, characterName: "Synthetic A" },
        { characterId: B, characterName: "Synthetic B" },
      ],
    });

    f.memberName.mockImplementationOnce(() => {
      f.setSelection(selection({ characterId: B, generation: 1 }));
      return Promise.resolve("Synthetic A");
    });
    expect(await f.usecase.readRoster("s1")).toBeNull();
  });

  it("assembles auto-Ansiblex status and guards oversized or ended sessions", async () => {
    const f = makeFixture();
    const readEvidence = vi.fn((characterId: typeof A) =>
      Promise.resolve(
        characterId === B
          ? { lastVerifiedSyncAtMs: 5_000, bridges: [{ from: WEST, to: EAST }] }
          : undefined,
      ),
    );
    const deps = { requiredScopes: ["read_structures"], readEvidence };
    const status = await f.usecase.readAutoAnsiblexStatus(selection(), deps);
    expect(status).toEqual({
      kind: "ok",
      body: {
        characters: [
          {
            characterId: A,
            characterName: "Synthetic A",
            scopeAvailable: true,
            lastVerified: null,
          },
          {
            characterId: B,
            characterName: "Synthetic B",
            scopeAvailable: true,
            lastVerified: { at: new Date(5_000).toISOString(), bridgeCount: 1 },
          },
        ],
      },
    });

    f.getAccount.mockResolvedValueOnce(null);
    expect(await f.usecase.readAutoAnsiblexStatus(selection(), deps)).toEqual({ kind: "ended" });

    f.getAccount.mockResolvedValueOnce({
      id: ACCOUNT_A,
      characterIds: Array.from({ length: AUTO_ANSIBLEX_MEMBERS_MAX + 1 }, (_, index) =>
        toCharacterId(index + 1),
      ),
    });
    expect(await f.usecase.readAutoAnsiblexStatus(selection(), deps)).toEqual({
      kind: "unavailable",
    });

    f.accountOf.mockResolvedValueOnce(null);
    expect(await f.usecase.readAutoAnsiblexStatus(selection(), deps)).toEqual({ kind: "ended" });

    f.accountOf.mockResolvedValueOnce(toAccountId("acct-b"));
    expect(await f.usecase.readAutoAnsiblexStatus(selection(), deps)).toEqual({ kind: "ended" });
  });

  it("filters online roster markers safely and refuses accounts above MAX_ONLINE_ROSTER", async () => {
    const f = makeFixture();
    const hasRequiredScopes = (scopes: readonly string[]) =>
      scopes.includes("read_location") && scopes.includes("read_online");
    const isOnline = vi.fn((characterId: typeof A) => Promise.resolve(characterId === A));
    const readLocation = vi.fn(() =>
      Promise.resolve<
        | { readonly status: "located"; readonly systemId: typeof WEST }
        | { readonly status: "scopeMissing" }
      >({ status: "located", systemId: WEST }),
    );
    const refreshToken = vi.fn((_before: LocalAccountSelection, characterId: typeof A) =>
      Promise.resolve({
        characterId,
        accessToken: "fake-access",
        scopes: ["read_location", "read_online"],
      }),
    );
    const readEvidence = vi.fn<
      (characterId: typeof A) => Promise<CharacterAnsiblexEvidence | undefined>
    >(() => Promise.reject(new Error("corrupt saved bridges")));

    const result = await f.usecase.readOnlineRosterLocations(
      selection(),
      () => Promise.resolve(true),
      {
        isOnline,
        readLocation,
        refreshToken,
        hasRequiredScopes,
        hasMarkerSystem: (systemId) => Promise.resolve(systemId === WEST),
        readEvidence,
      },
    );
    expect(result.kind).toBe("ok");
    if (result.kind === "ok") {
      expect(result.body.markers).toEqual([
        { characterId: A, characterName: "Synthetic A", systemId: WEST },
      ]);
    }

    // Valid evidence attaches `ansiblex`, and a throwing member does not hide another marker.
    const evidence: CharacterAnsiblexEvidence = {
      lastVerifiedSyncAtMs: 5_000,
      bridges: [{ from: WEST, to: EAST }],
    };
    isOnline.mockImplementation((characterId) =>
      characterId === B ? Promise.reject(new Error("esi error")) : Promise.resolve(true),
    );
    readEvidence.mockResolvedValueOnce(evidence);
    const withEvidence = await f.usecase.readOnlineRosterLocations(
      selection(),
      () => Promise.resolve(true),
      {
        isOnline,
        readLocation,
        refreshToken,
        hasRequiredScopes,
        hasMarkerSystem: (systemId) => Promise.resolve(systemId === WEST),
        readEvidence,
      },
    );
    expect(withEvidence.kind).toBe("ok");
    if (withEvidence.kind === "ok") {
      expect(withEvidence.body.markers).toEqual([
        { characterId: A, characterName: "Synthetic A", systemId: WEST, ansiblex: evidence },
      ]);
    }

    // Missing grant metadata or narrowed scopes skip refreshToken entirely.
    f.grantMetadata.mockImplementation(({ characterId }) =>
      Promise.resolve(characterId === A ? null : { revision: "rev-1", scopes: ["read_location"] }),
    );
    refreshToken.mockClear();
    const skipped = await f.usecase.readOnlineRosterLocations(
      selection(),
      () => Promise.resolve(true),
      {
        isOnline: () => Promise.resolve(true),
        readLocation,
        refreshToken,
        hasRequiredScopes,
        hasMarkerSystem: () => Promise.resolve(true),
      },
    );
    expect(skipped.kind).toBe("ok");
    if (skipped.kind === "ok") expect(skipped.body.markers).toEqual([]);
    expect(refreshToken).not.toHaveBeenCalled();

    // Second grant metadata check failing mid-read omits the marker.
    let aMetaCalls = 0;
    f.grantMetadata.mockImplementation(({ characterId }) => {
      if (characterId === B) return Promise.resolve(null);
      aMetaCalls += 1;
      return Promise.resolve(
        aMetaCalls === 1 ? { revision: "rev-1", scopes: ["read_location", "read_online"] } : null,
      );
    });
    const revokedMidRead = await f.usecase.readOnlineRosterLocations(
      selection(),
      () => Promise.resolve(true),
      {
        isOnline: () => Promise.resolve(true),
        readLocation,
        refreshToken,
        hasRequiredScopes,
        hasMarkerSystem: () => Promise.resolve(true),
      },
    );
    expect(revokedMidRead.kind).toBe("ok");
    if (revokedMidRead.kind === "ok") expect(revokedMidRead.body.markers).toEqual([]);

    // scopeMissing and systems outside markerSystems are excluded.
    f.grantMetadata.mockResolvedValue({
      revision: "rev-1",
      scopes: ["read_location", "read_online"],
    });
    readLocation.mockResolvedValueOnce({ status: "scopeMissing" });
    readLocation.mockResolvedValueOnce({ status: "located", systemId: EAST });
    const excluded = await f.usecase.readOnlineRosterLocations(
      selection(),
      () => Promise.resolve(true),
      {
        isOnline: () => Promise.resolve(true),
        readLocation,
        refreshToken,
        hasRequiredScopes,
        hasMarkerSystem: (systemId) => Promise.resolve(systemId === WEST),
      },
    );
    expect(excluded.kind).toBe("ok");
    if (excluded.kind === "ok") expect(excluded.body.markers).toEqual([]);

    // Oversized account (must include active character A so it hits tooLarge instead of ended).
    f.getAccount.mockResolvedValueOnce({
      id: ACCOUNT_A,
      characterIds: [
        A,
        ...Array.from({ length: MAX_ONLINE_ROSTER }, (_, i) => toCharacterId(200 + i)),
      ],
    });
    refreshToken.mockClear();
    expect(
      await f.usecase.readOnlineRosterLocations(selection(), () => Promise.resolve(true), {
        isOnline,
        readLocation,
        refreshToken,
        hasRequiredScopes: () => true,
        hasMarkerSystem: () => Promise.resolve(true),
      }),
    ).toEqual({ kind: "tooLarge" });
    expect(refreshToken).not.toHaveBeenCalled();

    // Session ending mid-read skips location read and returns ended.
    readLocation.mockClear();
    expect(
      await f.usecase.readOnlineRosterLocations(selection(), () => Promise.resolve(false), {
        isOnline: () => Promise.resolve(true),
        readLocation,
        refreshToken,
        hasRequiredScopes: () => true,
        hasMarkerSystem: () => Promise.resolve(true),
      }),
    ).toEqual({ kind: "ended" });
    expect(readLocation).not.toHaveBeenCalled();
  });
});
