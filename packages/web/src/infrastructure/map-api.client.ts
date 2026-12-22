import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  SYSTEM_SEARCH_MAX_RESULTS,
  SYSTEM_SEARCH_NAME_PARAM,
  SYSTEM_SEARCH_PATH,
  type SecurityBand,
  type SystemSearchResponse,
  type SystemSearchResponseSystem,
} from "@yomawari/shared/map";
import { z } from "zod";
import type { ApiResult } from "../application/api-result.port";
import type { MapApi } from "../application/map-api.port";

const securityBandSchema: z.ZodType<SecurityBand> = z.enum(["high", "low", "null", "wormhole"]);

const systemSearchSystemSchema: z.ZodType<SystemSearchResponseSystem> = z.object({
  id: z.number().int(),
  name: z.string(),
  securityStatus: z.number().min(-1).max(1),
  securityBand: securityBandSchema,
});

// The type annotation fails the build if the schema and the shared SystemSearchResponse drift apart.
const systemSearchResponseSchema: z.ZodType<SystemSearchResponse> = z.object({
  systemMatches: z.array(systemSearchSystemSchema).max(SYSTEM_SEARCH_MAX_RESULTS),
});

/** The map API over HTTP, on the same origin (the Vite dev server proxies /api to the server). */
export class MapApiClient implements MapApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  searchSystems(text: string): Promise<ApiResult<SystemSearchResponse>> {
    const params = new URLSearchParams({ [SYSTEM_SEARCH_NAME_PARAM]: text });
    return this.get(`${SYSTEM_SEARCH_PATH}?${params.toString()}`);
  }

  private async get(url: string): Promise<ApiResult<SystemSearchResponse>> {
    try {
      const response = await this.fetchFn(url);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = systemSearchResponseSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
