import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { locationPath, type PlayerLocationResponse } from "@yomawari/shared/location";
import { z } from "zod";
import type { LocationApi } from "../application/location-api.port";
import type { ApiResult } from "../application/api-result.port";

// The type annotation fails the build if the schema and the shared type drift apart.
const locationSchema: z.ZodType<PlayerLocationResponse> = z.object({
  systemId: z.number().int().positive(),
});

/** A request with no answer by then fails, so that the polling goes on. */
const TIMEOUT_MS = 10_000;

/** The player location API over HTTP, on the same origin (the session cookie goes with it). */
export class LocationApiClient implements LocationApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async current(characterId: number): Promise<ApiResult<PlayerLocationResponse>> {
    try {
      const response = await this.fetchFn(locationPath(characterId), {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) {
        return {
          kind: "error",
          code: body.error.code,
          ...(body.error.reason !== undefined ? { reason: body.error.reason } : {}),
        };
      }
      const parsed = locationSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down or too slow, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
