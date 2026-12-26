import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  AUTH_LINKED_CHARACTER_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  type AuthMeResponse,
} from "@yomawari/shared/auth";
import {
  savedDataPath,
  termsAcceptancePath,
  type TermsAcceptanceRequest,
} from "@yomawari/shared/terms";
import { z } from "zod";
import type { AuthApi } from "../application/auth-api.port";
import type { ApiResult } from "../application/api-result.port";

// The header shows the name and builds the portrait URL from the id, so the body is checked;
// another shape counts as a failure (the header then shows nothing). The type annotation fails
// the build when the schema and the shared type drift apart.
const authMeSchema: z.ZodType<AuthMeResponse> = z
  .object({
    loginAvailable: z.boolean(),
    analyticsMeasurementId: z.string().optional().catch(undefined),
    acceptedTermsVersion: z.string().nullable().optional(),
    session: z
      .object({
        characterId: z.number().int().positive(),
        characterName: z.string(),
        scopes: z.array(z.string()),
        createdAt: z.string(),
        expiresAt: z.iso.datetime(),
      })
      .nullable(),
    linkedCharacters: z
      .array(
        z.object({
          characterId: z.number().int().positive(),
          characterName: z.string(),
          scopes: z.array(z.string()),
          loginRequired: z.boolean(),
        }),
      )
      .optional(),
  })
  .transform(({ analyticsMeasurementId, acceptedTermsVersion, linkedCharacters, ...me }) => ({
    ...me,
    ...(analyticsMeasurementId === undefined ? {} : { analyticsMeasurementId }),
    ...(acceptedTermsVersion === undefined ? {} : { acceptedTermsVersion }),
    ...(linkedCharacters === undefined ? {} : { linkedCharacters }),
  }));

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
      if (initial && parsed.data.session) this.initialStream = { response: initial, startedAt };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }

  logout(): Promise<ApiResult<void>> {
    delete this.initialStream;
    return this.change(204, AUTH_LOGOUT_PATH, { method: "DELETE" });
  }

  removeCharacter(id: number): Promise<ApiResult<void>> {
    const path = AUTH_LINKED_CHARACTER_PATH.replace(":characterId", String(id));
    return this.change(204, path, { method: "DELETE" });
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
