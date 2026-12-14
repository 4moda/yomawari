import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  DIPLOMACY_HOLDER_PATH,
  DIPLOMACY_SOVEREIGNTY_PATH,
  DIPLOMACY_SYSTEM_ID_PARAM,
  type SovereigntyHolderResponse,
  type SovereigntyRelationDto,
  type SovereigntyRelationsResponse,
} from "@yomawari/shared/diplomacy";
import { z } from "zod";
import type { DiplomacyApi } from "../application/diplomacy-api.port";
import type { ApiResult } from "../application/map-api.port";

const sovereigntyRelationSchema: z.ZodType<SovereigntyRelationDto> = z.object({
  systemId: z.number().int(),
  relation: z.enum(["friendly", "neutral", "hostile"]),
});

// The type annotation fails the build if the schema and the shared SovereigntyRelationsResponse drift apart.
const sovereigntyRelationsSchema: z.ZodType<SovereigntyRelationsResponse> = z.object({
  systems: z.array(sovereigntyRelationSchema),
  personalized: z.boolean(),
});

const holderSchema: z.ZodType<SovereigntyHolderResponse> = z.object({
  holder: z
    .object({ allianceId: z.number().int(), name: z.string(), ticker: z.string() })
    .nullable(),
});

/** The diplomacy API over HTTP, on the same origin (the session cookie goes with it). */
export class DiplomacyApiClient implements DiplomacyApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  sovereignty(): Promise<ApiResult<SovereigntyRelationsResponse>> {
    return this.get(DIPLOMACY_SOVEREIGNTY_PATH, sovereigntyRelationsSchema);
  }

  holder(systemId: number): Promise<ApiResult<SovereigntyHolderResponse>> {
    const query = `${DIPLOMACY_SYSTEM_ID_PARAM}=${String(systemId)}`;
    return this.get(`${DIPLOMACY_HOLDER_PATH}?${query}`, holderSchema);
  }

  private async get<T>(path: string, schema: z.ZodType<T>): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(path);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = schema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
