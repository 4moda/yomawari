import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { AUTH_LOGOUT_PATH, AUTH_ME_PATH, type AuthMeResponse } from "@yomawari/shared/auth";
import { z } from "zod";
import type { AuthApi } from "../application/auth-api.port";
import type { ApiResult } from "../application/map-api.port";

// The header shows the name and builds the portrait URL from the id, so the body is checked;
// another shape counts as a failure (the header then shows nothing). The type annotation fails
// the build when the schema and the shared type drift apart.
const authMeSchema: z.ZodType<AuthMeResponse> = z.object({
  character: z.object({ id: z.number().int().positive(), name: z.string() }).nullable(),
  loginAvailable: z.boolean(),
});

/** The login API over HTTP, on the same origin (the session cookie goes with it). */
export class AuthApiClient implements AuthApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  me(): Promise<ApiResult<AuthMeResponse>> {
    return this.request(AUTH_ME_PATH);
  }

  logout(): Promise<ApiResult<AuthMeResponse>> {
    // The browser adds the Origin header, which the server checks on every DELETE.
    return this.request(AUTH_LOGOUT_PATH, { method: "DELETE" });
  }

  private async request(url: string, init?: RequestInit): Promise<ApiResult<AuthMeResponse>> {
    try {
      const response = await (init === undefined ? this.fetchFn(url) : this.fetchFn(url, init));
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
}
