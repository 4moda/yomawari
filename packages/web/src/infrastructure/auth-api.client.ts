import { JUMP_BRIDGES_MAX } from "@yomawari/shared/jump-bridges";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
  AUTH_ROSTER_PATH,
  AUTH_SELECT_CHARACTER_PATH,
  type AuthAddCharacterStartResponse,
  type AuthMeResponse,
  type AuthOnlineRosterLocationsResponse,
  type AuthRosterResponse,
  type AuthSelectCharacterRequest,
} from "@yomawari/shared/auth";
import { z } from "zod";
import type { AuthApi, SelectCharacterResult } from "../application/auth-api.port";
import type { ApiResult } from "../application/map-api.port";

// The header shows the name and builds the portrait URL from the id, so the body is checked;
// another shape counts as a failure (the header then shows nothing). The type annotation fails
// the build when the schema and the shared type drift apart.
const authMeSchema: z.ZodType<AuthMeResponse> = z
  .object({
    loginAvailable: z.boolean(),
    rosterAvailable: z.literal(true).optional(),
    selectionGeneration: z.number().int().nonnegative().optional().catch(undefined),
    sharedSettingsAvailable: z.literal(true).optional().catch(undefined),
    characterAnsiblexAvailable: z.literal(true).optional().catch(undefined),
    staticUniverseMapAvailable: z.literal(true).optional().catch(undefined),
    latestSnapshotAvailable: z.literal(true).optional().catch(undefined),
    onlineRosterLocationsAvailable: z.literal(true).optional().catch(undefined),
    browserIntelAvailable: z.literal(true).optional().catch(undefined),
    session: z
      .object({
        characterId: z.number().int().positive(),
        characterName: z.string(),
        scopes: z.array(z.string()),
        createdAt: z.string(),
        expiresAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .transform(
    ({
      rosterAvailable,
      selectionGeneration,
      sharedSettingsAvailable,
      characterAnsiblexAvailable,
      staticUniverseMapAvailable,
      latestSnapshotAvailable,
      onlineRosterLocationsAvailable,
      browserIntelAvailable,
      ...me
    }) => {
      const verified =
        me.loginAvailable &&
        rosterAvailable &&
        me.session !== null &&
        selectionGeneration !== undefined;
      return {
        ...me,
        ...(rosterAvailable ? { rosterAvailable } : {}),
        ...(verified ? { selectionGeneration } : {}),
        ...(verified && sharedSettingsAvailable ? { sharedSettingsAvailable } : {}),
        ...(verified && characterAnsiblexAvailable ? { characterAnsiblexAvailable } : {}),
        ...(verified && staticUniverseMapAvailable ? { staticUniverseMapAvailable } : {}),
        ...(verified && staticUniverseMapAvailable && onlineRosterLocationsAvailable
          ? { onlineRosterLocationsAvailable }
          : {}),
        ...(verified &&
        staticUniverseMapAvailable &&
        onlineRosterLocationsAvailable &&
        sharedSettingsAvailable &&
        browserIntelAvailable
          ? { browserIntelAvailable }
          : {}),
        ...(verified && staticUniverseMapAvailable && latestSnapshotAvailable
          ? { latestSnapshotAvailable }
          : {}),
      };
    },
  );

const characterId = z.number().int().positive();
const rosterSchema: z.ZodType<AuthRosterResponse> = z.object({
  activeCharacterId: characterId,
  characters: z.array(z.object({ characterId, characterName: z.string().nullable() })),
});
const evidenceSchema = z.object({
  lastVerifiedSyncAtMs: z.number().int().positive().max(8.64e15),
  bridges: z
    .array(z.object({ from: characterId, to: characterId }).refine(({ from, to }) => from < to))
    .max(JUMP_BRIDGES_MAX)
    .refine(
      (pairs) =>
        new Set(pairs.map(({ from, to }) => `${String(from)}:${String(to)}`)).size === pairs.length,
    ),
});
const onlineRosterSchema: z.ZodType<AuthOnlineRosterLocationsResponse> = z.object({
  observedAt: z.iso.datetime(),
  markers: z
    .array(
      z
        .object({
          characterId,
          characterName: z.string().nullable(),
          systemId: z.number().int().positive(),
          ansiblex: evidenceSchema.optional().catch(undefined),
        })
        .transform(({ ansiblex, ...marker }) =>
          ansiblex === undefined ? marker : { ...marker, ansiblex },
        ),
    )
    .max(8)
    .refine(
      (markers) => new Set(markers.map((marker) => marker.characterId)).size === markers.length,
    ),
});
const addCharacterSchema: z.ZodType<AuthAddCharacterStartResponse> = z.object({
  redirect: z.url(),
});

/** The login API over HTTP, on the same origin (the session cookie goes with it). */
export class AuthApiClient implements AuthApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async me(signal?: AbortSignal): Promise<ApiResult<AuthMeResponse>> {
    try {
      const response = signal
        ? await this.fetchFn(AUTH_ME_PATH, { signal })
        : await this.fetchFn(AUTH_ME_PATH);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = authMeSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }

  async onlineRosterLocations(
    signal: AbortSignal,
  ): Promise<ApiResult<AuthOnlineRosterLocationsResponse>> {
    try {
      const response = await this.fetchFn(AUTH_ONLINE_ROSTER_LOCATIONS_PATH, {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) return { kind: "error", code: "internal" };
      const parsed = onlineRosterSchema.safeParse(await response.json());
      return parsed.success
        ? { kind: "ok", value: parsed.data }
        : { kind: "error", code: "internal" };
    } catch {
      return { kind: "error", code: "internal" };
    }
  }

  roster(signal?: AbortSignal): Promise<ApiResult<AuthRosterResponse>> {
    return this.readRoster(
      rosterSchema,
      signal
        ? {
            cache: "no-store",
            credentials: "same-origin",
            mode: "same-origin",
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          }
        : undefined,
    );
  }

  startAddCharacter(): Promise<ApiResult<AuthAddCharacterStartResponse>> {
    return this.readRoster(addCharacterSchema, { method: "POST" });
  }

  private async readRoster<T>(schema: z.ZodType<T>, options?: RequestInit): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(AUTH_ROSTER_PATH, options);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = schema.safeParse(body);
      return response.ok && parsed.success
        ? { kind: "ok", value: parsed.data }
        : { kind: "error", code: "internal" };
    } catch {
      return { kind: "error", code: "internal" };
    }
  }

  async selectCharacter(request: AuthSelectCharacterRequest): Promise<SelectCharacterResult> {
    try {
      const response = await this.fetchFn(AUTH_SELECT_CHARACTER_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 204) return "selected";
      if (response.status === 409) return "stale";
      return "failed";
    } catch {
      return "failed";
    }
  }

  async logout(): Promise<ApiResult<void>> {
    try {
      // The browser adds the Origin header, which the server checks on every DELETE.
      const response = await this.fetchFn(AUTH_LOGOUT_PATH, { method: "DELETE" });
      if (response.status === 204) return { kind: "ok", value: undefined };
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      return { kind: "error", code: "internal" };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
