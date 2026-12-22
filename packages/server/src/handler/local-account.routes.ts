import { apiError } from "@yomawari/shared/api-error";
import {
  AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
  AUTH_SELECT_CHARACTER_PATH,
  type AuthOnlineRosterLocationsResponse,
} from "@yomawari/shared/auth";
import {
  JUMP_BRIDGES_PATH,
  JUMP_BRIDGES_SYNC_PATH,
  LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
  type AnsiblexAutoSyncStatusResponse,
} from "@yomawari/shared/jump-bridges";
import { LOCATION_PATH } from "@yomawari/shared/location";
import type { AuthSessionResult } from "../presentation/identity/auth.controller";
import { checkCharacterParam, statusOf, type ApiReply, type ApiRoute } from "./api.routes";

export interface LocalAccountRouteSelection {
  readonly characterId: NonNullable<AuthSessionResult["characterId"]>;
}

export type LocalAccountSelectionResult =
  "selected" | "ended" | "stale" | "forbidden" | "unavailable";

export type LocalAccountLocationResult =
  { readonly status: "scopeMissing" } | { readonly status: "located"; readonly systemId: number };

export type LocalAccountAutoAnsiblexStatusResult =
  | { readonly kind: "ok"; readonly body: AnsiblexAutoSyncStatusResponse }
  | { readonly kind: "ended" }
  | { readonly kind: "unavailable" };

export type LocalAccountOnlineRosterResult =
  | { readonly kind: "ok"; readonly body: AuthOnlineRosterLocationsResponse }
  | { readonly kind: "ended" }
  | { readonly kind: "tooLarge" };

export interface LocalAccountRoutesDeps<TSelection extends LocalAccountRouteSelection, TToken> {
  readonly sessionName: string;
  /** Session auth and optional roster/settings routes, already protected by `session.protect`. */
  readonly sessionRoutes: readonly ApiRoute[];
  readonly current: (secret: string | undefined) => Promise<TSelection | null>;
  readonly stillCurrent: (before: TSelection) => Promise<boolean>;
  readonly isSameAccountSession: (before: TSelection, after: TSelection) => boolean;
  readonly selectCharacter: (
    selection: TSelection,
    characterId: number,
    generation: number,
  ) => Promise<LocalAccountSelectionResult>;
  readonly location: {
    readonly refreshToken: (before: TSelection) => Promise<TToken | null>;
    readonly read: (token: TToken) => Promise<LocalAccountLocationResult>;
  };
  readonly ansiblex?: {
    readonly get: (characterId: TSelection["characterId"]) => Promise<unknown>;
    readonly refreshToken: (before: TSelection) => Promise<TToken | null>;
    readonly sync: (before: TSelection, token: TToken) => Promise<unknown>;
  };
  readonly autoAnsiblex?: {
    readonly trigger: (sponsor: TSelection) => void;
    readonly status: (sponsor: TSelection) => Promise<LocalAccountAutoAnsiblexStatusResult>;
  };
  readonly onlineRoster?: {
    readonly read: (
      before: TSelection,
      accountStillLive: () => Promise<boolean>,
    ) => Promise<LocalAccountOnlineRosterResult>;
  };
}

/**
 * Routing table for the isolated local multi-character core. No Hono here.
 *
 * Local-only extensions (outside ADR 0028 openapi.yaml):
 * - GET  /api/v1/sessions/current/online-locations   (when onlineRoster is enabled)
 * - POST /api/v1/sessions/current/ansiblex-auto-sync (when ansiblex and autoAnsiblex are enabled)
 * - GET  /api/v1/sessions/current/ansiblex-auto-sync (when ansiblex and autoAnsiblex are enabled)
 * - POST /api/v1/sessions/current/active-character
 *
 * Local-account variants of ADR 0028 paths (add 409 selectionChanged and selected-grant refresh):
 * - GET  /api/v1/characters/:characterId/jump-bridges      (when ansiblex is enabled)
 * - POST /api/v1/characters/:characterId/jump-bridges/sync (when ansiblex is enabled)
 * - GET  /api/v1/characters/:characterId/location
 */
export function createLocalAccountRoutes<TSelection extends LocalAccountRouteSelection, TToken>(
  deps: LocalAccountRoutesDeps<TSelection, TToken>,
): readonly ApiRoute[] {
  const { sessionName, current, stillCurrent, isSameAccountSession } = deps;
  const ansiblex = deps.ansiblex;
  const autoAnsiblex = deps.autoAnsiblex;
  const onlineRoster = deps.onlineRoster;

  const ansiblexRoutes: readonly ApiRoute[] =
    ansiblex === undefined
      ? []
      : [
          {
            method: "GET",
            path: JUMP_BRIDGES_PATH,
            access: "session",
            responses: [200, 400, 401, 403, 409],
            async handle({ cookies, params }) {
              const before = await current(cookies[sessionName]);
              if (!before) return ended();
              const mismatch = checkCharacterParam(params, before.characterId);
              if (mismatch) return mismatch;
              const result = await ansiblex.get(before.characterId);
              if (!(await stillCurrent(before))) return stale();
              return { status: 200, body: result, noStore: true };
            },
          },
          {
            method: "POST",
            path: JUMP_BRIDGES_SYNC_PATH,
            access: "session",
            requiresWebOrigin: true,
            maxBodyBytes: 1024,
            responses: [200, 400, 401, 403, 409, 503],
            async handle({ cookies, params }) {
              const before = await current(cookies[sessionName]);
              if (!before) return ended();
              const mismatch = checkCharacterParam(params, before.characterId);
              if (mismatch) return mismatch;
              try {
                const token = await ansiblex.refreshToken(before);
                if (!(await stillCurrent(before))) return stale();
                if (!token) return failure(503, "unavailable", "Ansiblex sync unavailable");
                const result = await ansiblex.sync(before, token);
                // A response can become stale after a valid commit. Discard it; never undo the write.
                if (!(await stillCurrent(before))) return stale();
                return { status: statusOf(result), body: result, noStore: true };
              } catch {
                return failure(503, "unavailable", "Ansiblex sync unavailable");
              }
            },
          },
        ];

  const autoAnsiblexRoutes: readonly ApiRoute[] =
    ansiblex === undefined || autoAnsiblex === undefined
      ? []
      : [
          {
            method: "POST",
            path: LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
            access: "session",
            requiresWebOrigin: true,
            maxBodyBytes: 128,
            responses: [202, 400, 401, 403],
            async handle({ cookies, body, query }) {
              const sponsor = await current(cookies[sessionName]);
              if (!sponsor) return ended();
              if (body !== undefined || Object.keys(query).length !== 0)
                return failure(400, "badRequest", "Ansiblex auto-sync does not accept inputs");
              autoAnsiblex.trigger(sponsor);
              return { status: 202, body: null, noStore: true };
            },
          },
          {
            method: "GET",
            path: LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
            access: "session",
            responses: [200, 400, 401, 503],
            async handle({ cookies, query }) {
              try {
                const sponsor = await current(cookies[sessionName]);
                if (!sponsor) return ended();
                if (Object.keys(query).length !== 0)
                  return failure(400, "badRequest", "Ansiblex status does not accept inputs");
                const outcome = await autoAnsiblex.status(sponsor);
                if (outcome.kind === "ended") return ended();
                if (outcome.kind === "unavailable")
                  return failure(503, "unavailable", "Ansiblex status unavailable");
                return { status: 200, body: outcome.body, noStore: true };
              } catch {
                return failure(503, "unavailable", "Ansiblex status unavailable");
              }
            },
          },
        ];

  const onlineRosterRoutes: readonly ApiRoute[] =
    onlineRoster === undefined
      ? []
      : [
          {
            method: "GET",
            path: AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
            access: "session",
            responses: [200, 401, 503],
            async handle({ cookies }) {
              try {
                const before = await current(cookies[sessionName]);
                if (!before) return ended();
                const accountStillLive = async () => {
                  const after = await current(cookies[sessionName]);
                  // Markers belong to this browser/account, not the selected actor or generation.
                  return after !== null && isSameAccountSession(before, after);
                };
                const outcome = await onlineRoster.read(before, accountStillLive);
                if (outcome.kind === "ended") return ended();
                if (outcome.kind === "tooLarge")
                  return failure(503, "unavailable", "Online roster is too large for this preview");
                return { status: 200, body: outcome.body, noStore: true };
              } catch {
                return failure(503, "unavailable", "Online roster unavailable");
              }
            },
          },
        ];

  return [
    ...onlineRosterRoutes,
    ...ansiblexRoutes,
    ...autoAnsiblexRoutes,
    ...deps.sessionRoutes,
    {
      method: "POST",
      path: AUTH_SELECT_CHARACTER_PATH,
      access: "session",
      requiresWebOrigin: true,
      maxBodyBytes: 1024,
      responses: [204, 400, 401, 403, 409],
      async handle({ cookies, body }) {
        const selection = await current(cookies[sessionName]);
        if (!selection) return ended();
        const parsed = parseSelection(body);
        if (parsed === null) return failure(400, "badRequest", "Invalid character selection");
        const result = await deps.selectCharacter(selection, parsed.characterId, parsed.generation);
        if (result === "selected") return { status: 204, noStore: true };
        if (result === "ended") return ended();
        if (result === "stale") return stale();
        return failure(403, "forbidden", "Character is not available to this account");
      },
    },
    {
      method: "GET",
      path: LOCATION_PATH,
      access: "session",
      responses: [200, 401, 403, 409, 503],
      async handle({ cookies, params }) {
        const before = await current(cookies[sessionName]);
        if (!before) return ended();
        if (String(before.characterId) !== params?.["characterId"]) {
          return failure(403, "forbidden", "Character is not selected");
        }
        try {
          const token = await deps.location.refreshToken(before);
          if (!(await stillCurrent(before))) return stale();
          if (!token) return unavailable();
          const result = await deps.location.read(token);
          if (!(await stillCurrent(before))) return stale();
          if (result.status === "scopeMissing")
            return failure(403, "forbidden", "Location scope is missing");
          return { status: 200, body: { systemId: result.systemId }, noStore: true };
        } catch {
          return unavailable();
        }
      },
    },
  ];
}

function parseSelection(body: unknown): { characterId: number; generation: number } | null {
  if (
    typeof body !== "object" ||
    body === null ||
    Object.keys(body).length !== 2 ||
    !("characterId" in body) ||
    !("generation" in body) ||
    typeof body.characterId !== "number" ||
    !Number.isSafeInteger(body.characterId) ||
    body.characterId <= 0 ||
    typeof body.generation !== "number" ||
    !Number.isSafeInteger(body.generation) ||
    body.generation < 0
  )
    return null;
  return { characterId: body.characterId, generation: body.generation };
}

function failure(
  status: 400 | 401 | 403 | 503,
  code: Parameters<typeof apiError>[0],
  message: string,
): ApiReply {
  return { status, body: apiError(code, message), noStore: true };
}

function ended() {
  return failure(401, "unauthorized", "Login required");
}
function unavailable() {
  return failure(503, "unavailable", "Location is temporarily unavailable");
}
function stale(): ApiReply {
  return {
    status: 409,
    body: { error: { code: "selectionChanged", message: "Character selection changed" } },
    noStore: true,
  };
}
