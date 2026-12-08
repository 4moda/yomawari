import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  DIPLOMACY_SOVEREIGNTY_PATH,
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

/** The diplomacy API over HTTP, on the same origin (the session cookie goes with it). */
export class DiplomacyApiClient implements DiplomacyApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async sovereignty(): Promise<ApiResult<SovereigntyRelationsResponse>> {
    try {
      const response = await this.fetchFn(DIPLOMACY_SOVEREIGNTY_PATH);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = sovereigntyRelationsSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
