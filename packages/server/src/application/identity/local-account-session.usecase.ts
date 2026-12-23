import type {
  AuthOnlineRosterLocationsResponse,
  AuthRosterResponse,
  CharacterAnsiblexEvidence,
} from "@yomawari/shared/auth";
import type { AccountId } from "@yomawari/shared/domain/identity/account.entity";
import {
  startSession,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import {
  toCharacterId,
  type CharacterId,
} from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  AUTO_ANSIBLEX_MEMBERS_MAX,
  type AnsiblexAutoSyncStatusResponse,
} from "@yomawari/shared/jump-bridges";
import type { AccountGrantRepository } from "./account-grant-repository.port";
import type { AccountRepository } from "./account-repository.port";
import type { AccountSessionBinding } from "./add-character-intent.port";
import type { EsiAccessToken } from "./esi-token.usecase";
import type { EveSso } from "./eve-sso.port";
import { redeemVerifiedLogin, type PendingLogin } from "./login.usecase";
import type { SessionSecrets } from "./session-secrets.port";

// Each verified candidate can require one refresh and up to two reads. Refuse rather than
// implying that a partial roster above this fixture limit is the answer. No background retries.
export const MAX_ONLINE_ROSTER = 8;

type OnlineMarker = AuthOnlineRosterLocationsResponse["markers"][number];

export interface LocalAccountSelection extends AccountSessionBinding {
  readonly characterId: CharacterId;
  readonly characterName: string;
  readonly scopes: readonly string[];
  readonly generation: number;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

export type LocalAccountSelectionResult = "selected" | "stale" | "unavailable" | "ended";

export type LocalAutoAnsiblexStatusResult =
  | { readonly kind: "ok"; readonly body: AnsiblexAutoSyncStatusResponse }
  | { readonly kind: "ended" }
  | { readonly kind: "unavailable" };

export type LocalOnlineRosterResult =
  | { readonly kind: "ok"; readonly body: AuthOnlineRosterLocationsResponse }
  | { readonly kind: "ended" }
  | { readonly kind: "tooLarge" };

export interface LocalAccountSessionStore {
  selection(sessionId: SessionId): Promise<LocalAccountSelection | null>;
  isSelectionCurrent(expected: LocalAccountSelection): Promise<boolean>;
  seedSelection(
    session: Session,
    characterOwnerHash: string | undefined,
    oldId: SessionId | null,
    initializeNewAccount?: (accountId: AccountId, verifiedCharacter: CharacterId) => undefined,
  ): Promise<void>;
  revokeSelection(sessionId: SessionId): Promise<void>;
  select(
    sessionId: SessionId,
    characterId: CharacterId,
    generation: number,
  ): Promise<LocalAccountSelectionResult>;
  accountOf(sessionId: SessionId): Promise<AccountId | null>;
  memberName(accountId: AccountId, characterId: CharacterId): Promise<string | null>;
  isGrantAuthorized(
    sponsor: AccountSessionBinding,
    characterId: CharacterId,
    requiredScopes: readonly string[],
  ): Promise<boolean>;
}

export interface LocalAutoAnsiblexStatusDeps {
  readonly requiredScopes: readonly string[];
  readonly readEvidence: (
    characterId: CharacterId,
  ) => Promise<CharacterAnsiblexEvidence | undefined>;
}

export interface LocalOnlineRosterDeps {
  readonly isOnline: (characterId: CharacterId, accessToken: string) => Promise<unknown>;
  readonly readLocation: (
    token: EsiAccessToken,
  ) => Promise<
    | { readonly status: "located"; readonly systemId: SystemId }
    | { readonly status: "scopeMissing" }
  >;
  readonly refreshToken: (
    before: LocalAccountSelection,
    characterId: CharacterId,
  ) => Promise<EsiAccessToken | null>;
  readonly hasRequiredScopes: (scopes: readonly string[]) => boolean;
  readonly hasMarkerSystem: (systemId: SystemId) => Promise<boolean>;
  readonly readEvidence?: (
    characterId: CharacterId,
  ) => Promise<CharacterAnsiblexEvidence | undefined>;
}

export interface LocalAccountSessionDeps {
  readonly sso: Pick<EveSso, "startLogin" | "exchangeCode">;
  readonly secrets: SessionSecrets;
  readonly store: LocalAccountSessionStore;
  readonly accounts: Pick<AccountRepository, "get">;
  readonly grants: Pick<AccountGrantRepository, "metadata">;
  readonly initializeAccount?: (accountId: AccountId, characterId: CharacterId) => undefined;
}

export interface LocalAccountSessionUseCase {
  startLogin(): ReturnType<EveSso["startLogin"]>;
  completeLogin(input: {
    readonly code: string | undefined;
    readonly state: string | undefined;
    readonly pending: PendingLogin | null;
    readonly oldSessionSecret: string | undefined;
  }): Promise<{ readonly secret: string; readonly maxAgeSeconds: number } | null>;
  current(secret: string | null | undefined): Promise<LocalAccountSelection | null>;
  stillCurrent(before: LocalAccountSelection): Promise<boolean>;
  isSameAccountSession(before: LocalAccountSelection, after: LocalAccountSelection): boolean;
  selectCharacter(
    selection: LocalAccountSelection,
    characterId: number,
    generation: number,
  ): Promise<LocalAccountSelectionResult>;
  revokeSession(secret: string | undefined): Promise<void>;
  revokeById(id: SessionId): Promise<void>;
  hasBinding(id: SessionId): Promise<boolean>;
  readRoster(secret: string | null): Promise<AuthRosterResponse | null>;
  readAutoAnsiblexStatus(
    sponsor: LocalAccountSelection,
    deps: LocalAutoAnsiblexStatusDeps,
  ): Promise<LocalAutoAnsiblexStatusResult>;
  readOnlineRosterLocations(
    before: LocalAccountSelection,
    accountStillLive: () => Promise<boolean>,
    deps: LocalOnlineRosterDeps,
  ): Promise<LocalOnlineRosterResult>;
}

/**
 * Local multi-character session operations (no HTTP, Hono, SQLite, or cross-context imports).
 * Cross-context scopes, location/online readers, and Ansiblex evidence are supplied via ports.
 */
export function createLocalAccountSession(
  deps: LocalAccountSessionDeps,
): LocalAccountSessionUseCase {
  const { sso, secrets, store, accounts, grants, initializeAccount } = deps;
  const current = (secret: string | null | undefined) =>
    secret ? store.selection(secrets.idOf(secret)) : Promise.resolve(null);
  const stillCurrent = (before: LocalAccountSelection) => store.isSelectionCurrent(before);

  return {
    startLogin: () => sso.startLogin(),
    async completeLogin(input) {
      const result = await redeemVerifiedLogin(sso, {
        code: input.code,
        state: input.state,
        pending: input.pending,
      });
      if (result.kind !== "verified") return null;
      const secret = secrets.newSecret();
      const session = startSession({
        ...result.login,
        id: secrets.idOf(secret),
        createdAt: new Date(),
      });
      await store.seedSelection(
        session,
        result.login.characterOwnerHash,
        input.oldSessionSecret ? secrets.idOf(input.oldSessionSecret) : null,
        initializeAccount,
      );
      return {
        secret,
        maxAgeSeconds: Math.floor((session.expiresAt.getTime() - Date.now()) / 1000),
      };
    },
    current,
    stillCurrent,
    isSameAccountSession: (before, after) =>
      after.sessionId === before.sessionId && after.accountId === before.accountId,
    selectCharacter: (selection, characterId, generation) =>
      store.select(selection.sessionId, toCharacterId(characterId), generation),
    async revokeSession(secret) {
      if (secret) await store.revokeSelection(secrets.idOf(secret));
    },
    revokeById: (id) => store.revokeSelection(id),
    hasBinding: async (id) => (await store.selection(id)) !== null,
    async readRoster(secret) {
      const before = await current(secret);
      if (!before) return null;
      const account = await accounts.get(before.accountId);
      if (account === null || !account.characterIds.includes(before.characterId)) return null;
      const characters = await Promise.all(
        account.characterIds.map(async (characterId) => ({
          characterId,
          characterName: await store.memberName(before.accountId, characterId),
        })),
      );
      if (!(await stillCurrent(before))) return null;
      return { activeCharacterId: before.characterId, characters };
    },
    async readAutoAnsiblexStatus(sponsor, statusDeps) {
      const account = await accounts.get(sponsor.accountId);
      if (!account) return { kind: "ended" };
      if (account.characterIds.length > AUTO_ANSIBLEX_MEMBERS_MAX) return { kind: "unavailable" };
      const characters = await Promise.all(
        account.characterIds.map(async (characterId) => {
          const characterName = await store.memberName(sponsor.accountId, characterId);
          const scopeAvailable = await store.isGrantAuthorized(
            sponsor,
            characterId,
            statusDeps.requiredScopes,
          );
          const saved = await statusDeps.readEvidence(characterId);
          return {
            characterId,
            characterName,
            scopeAvailable,
            lastVerified:
              saved === undefined
                ? null
                : {
                    at: new Date(saved.lastVerifiedSyncAtMs).toISOString(),
                    bridgeCount: saved.bridges.length,
                  },
          };
        }),
      );
      if ((await store.accountOf(sponsor.sessionId)) !== sponsor.accountId)
        return { kind: "ended" };
      return { kind: "ok", body: { characters } };
    },
    async readOnlineRosterLocations(before, accountStillLive, rosterDeps) {
      const account = await accounts.get(before.accountId);
      if (!account || !account.characterIds.includes(before.characterId)) return { kind: "ended" };
      if (account.characterIds.length > MAX_ONLINE_ROSTER) return { kind: "tooLarge" };
      const observedAt = new Date().toISOString();
      const markers = await Promise.all(
        account.characterIds.map(async (characterId): Promise<OnlineMarker | null> => {
          try {
            const key = { accountId: before.accountId, characterId };
            const grant = await grants.metadata(key);
            if (!grant || !rosterDeps.hasRequiredScopes(grant.scopes)) return null;
            const token = await rosterDeps.refreshToken(before, characterId);
            if (!token || !rosterDeps.hasRequiredScopes(token.scopes)) return null;
            const online: unknown = await rosterDeps.isOnline(characterId, token.accessToken);
            if (online !== true) return null;
            if (!(await accountStillLive())) return null;
            const point = await rosterDeps.readLocation(token);
            if (point.status !== "located" || !(await rosterDeps.hasMarkerSystem(point.systemId)))
              return null;
            const characterName = await store.memberName(before.accountId, characterId);
            const owned = await grants.metadata(key);
            if (!owned || !rosterDeps.hasRequiredScopes(owned.scopes)) return null;
            // Compare only marker members of this verified account. A corrupt/unavailable
            // saved observation is unknown, not absence, and never hides a valid marker.
            const evidence = await rosterDeps.readEvidence?.(characterId).catch(() => undefined);
            return {
              characterId,
              characterName,
              systemId: point.systemId,
              ...(evidence === undefined ? {} : { ansiblex: evidence }),
            };
          } catch {
            // No last-known fallback or error detail, even when other members still qualify.
            return null;
          }
        }),
      );
      if (!(await accountStillLive())) return { kind: "ended" };
      return {
        kind: "ok",
        body: {
          observedAt,
          markers: markers.filter((marker) => marker !== null),
        },
      };
    },
  };
}
