import {
  AUTO_ANSIBLEX_MEMBERS_MAX,
  JUMP_BRIDGES_MAX,
  LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
  type AnsiblexAutoSyncStatusResponse,
} from "@yomawari/shared/jump-bridges";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
  AUTH_ROSTER_PATH,
  AUTH_ROSTER_SETUP_QUERY,
  AUTH_SELECT_CHARACTER_PATH,
  type AuthAddCharacterStartResponse,
  type AuthMeResponse,
  type AuthOnlineRosterLocationsResponse,
  type AuthRosterResponse,
  type AuthSelectCharacterRequest,
} from "@yomawari/shared/auth";
import {
  savedDataPath,
  termsAcceptancePath,
  type TermsAcceptanceRequest,
} from "@yomawari/shared/terms";
import { z } from "zod";
import type { AuthApi, SelectCharacterResult } from "../application/auth-api.port";
import type { ApiResult } from "../application/api-result.port";

// The header shows the name and builds the portrait URL from the id, so the body is checked;
// another shape counts as a failure (the header then shows nothing). The type annotation fails
// the build when the schema and the shared type drift apart.
const authMeSchema: z.ZodType<AuthMeResponse> = z
  .object({
    loginAvailable: z.boolean(),
    analyticsMeasurementId: z.string().optional().catch(undefined),
    acceptedTermsVersion: z.string().nullable().optional(),
    rosterAvailable: z.literal(true).optional(),
    accountSetupAvailable: z.literal(true).optional().catch(undefined),
    selectionGeneration: z.number().int().nonnegative().optional().catch(undefined),
    sharedSettingsAvailable: z.literal(true).optional().catch(undefined),
    characterAnsiblexAvailable: z.literal(true).optional().catch(undefined),
    autoAnsiblexAvailable: z.literal(true).optional().catch(undefined),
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
      analyticsMeasurementId,
      acceptedTermsVersion,
      rosterAvailable,
      accountSetupAvailable,
      selectionGeneration,
      sharedSettingsAvailable,
      characterAnsiblexAvailable,
      autoAnsiblexAvailable,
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
        ...(analyticsMeasurementId === undefined ? {} : { analyticsMeasurementId }),
        ...(acceptedTermsVersion === undefined ? {} : { acceptedTermsVersion }),
        ...(rosterAvailable ? { rosterAvailable } : {}),
        ...(me.loginAvailable && me.session !== null && !rosterAvailable && accountSetupAvailable
          ? { accountSetupAvailable }
          : {}),
        ...(verified ? { selectionGeneration } : {}),
        ...(verified && sharedSettingsAvailable ? { sharedSettingsAvailable } : {}),
        ...(verified && characterAnsiblexAvailable ? { characterAnsiblexAvailable } : {}),
        ...(verified && characterAnsiblexAvailable && autoAnsiblexAvailable
          ? { autoAnsiblexAvailable }
          : {}),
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
const autoAnsiblexSchema: z.ZodType<AnsiblexAutoSyncStatusResponse> = z.object({
  characters: z
    .array(
      z.object({
        characterId,
        characterName: z.string().nullable(),
        scopeAvailable: z.boolean(),
        lastVerified: z
          .object({
            at: z.iso.datetime(),
            bridgeCount: z.number().int().nonnegative().max(JUMP_BRIDGES_MAX),
          })
          .nullable(),
      }),
    )
    .max(AUTO_ANSIBLEX_MEMBERS_MAX)
    .refine(
      (members) => new Set(members.map((member) => member.characterId)).size === members.length,
    ),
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
  // The first socket can use the ticket issued with login. Keep it out of React state.
  private initialStream?: { response: Response; startedAt: number };

  readonly takeInitialStream = () => {
    const initial = this.initialStream;
    delete this.initialStream;
    if (initial && Date.now() - initial.startedAt < 10_000) return initial;
    return undefined;
  };

  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async me(signal?: AbortSignal): Promise<ApiResult<AuthMeResponse>> {
    try {
      delete this.initialStream;
      const startedAt = Date.now();
      const response = signal
        ? await this.fetchFn(AUTH_ME_PATH, { signal })
        : await this.fetchFn(AUTH_ME_PATH);
      const initial = !signal && response.ok ? response.clone() : undefined;
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = authMeSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      if (initial && parsed.data.session && !parsed.data.rosterAvailable)
        this.initialStream = { response: initial, startedAt };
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

  autoAnsiblexStatus(signal: AbortSignal): Promise<ApiResult<AnsiblexAutoSyncStatusResponse>> {
    return this.autoAnsiblexRequest(signal, 200, (body) => {
      const parsed = autoAnsiblexSchema.safeParse(body);
      return parsed.success
        ? { kind: "ok", value: parsed.data }
        : { kind: "error", code: "internal" };
    });
  }

  triggerAutoAnsiblex(signal: AbortSignal): Promise<ApiResult<void>> {
    return this.autoAnsiblexRequest(signal, 202, () => ({ kind: "ok", value: undefined }));
  }

  private async autoAnsiblexRequest<T>(
    signal: AbortSignal,
    expected: 200 | 202,
    accept: (body: unknown) => ApiResult<T>,
  ): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, {
        ...(expected === 202 ? { method: "POST" } : {}),
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        cache: "no-store",
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
      });
      if (response.status === 401) return { kind: "error", code: "unauthorized" };
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      return response.status === expected ? accept(body) : { kind: "error", code: "internal" };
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

  startAddCharacter(accountSetup = false): Promise<ApiResult<AuthAddCharacterStartResponse>> {
    const path = accountSetup
      ? `${AUTH_ROSTER_PATH}?${new URLSearchParams({ [AUTH_ROSTER_SETUP_QUERY.name]: AUTH_ROSTER_SETUP_QUERY.value }).toString()}`
      : AUTH_ROSTER_PATH;
    return this.readRoster(addCharacterSchema, { method: "POST" }, path);
  }

  private async readRoster<T>(
    schema: z.ZodType<T>,
    options?: RequestInit,
    path: string = AUTH_ROSTER_PATH,
  ): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(path, options);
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

  logout(): Promise<ApiResult<void>> {
    delete this.initialStream;
    return this.change(204, AUTH_LOGOUT_PATH, { method: "DELETE" });
  }

  acceptTerms(id: number, version: string): Promise<ApiResult<void>> {
    return this.change(200, termsAcceptancePath(id), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version } satisfies TermsAcceptanceRequest),
    });
  }

  deleteSavedData(id: number): Promise<ApiResult<void>> {
    delete this.initialStream;
    return this.change(204, savedDataPath(id), { method: "DELETE" });
  }

  /** The browser adds the Origin header, which the server checks on every change. */
  private async change(
    expected: 200 | 204,
    path: string,
    init: RequestInit,
  ): Promise<ApiResult<void>> {
    try {
      const response = await this.fetchFn(path, init);
      if (response.status === expected) return { kind: "ok", value: undefined };
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      return { kind: "error", code: "internal" };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
