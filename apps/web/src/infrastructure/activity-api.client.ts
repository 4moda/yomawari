import {
  ACTIVITY_SYSTEMS_PATH,
  type SystemActivityDto,
  type SystemActivityResponse,
} from "@yomawari/shared/activity";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { z } from "zod";
import type { ActivityApi } from "../application/activity-api.port";
import type { ApiResult } from "../application/map-api.port";

const nonNegativeInt = z.number().int().min(0);

const systemActivitySchema: z.ZodType<SystemActivityDto> = z.object({
  systemId: z.number().int(),
  shipJumps: nonNegativeInt,
  shipKills: nonNegativeInt,
  podKills: nonNegativeInt,
  npcKills: nonNegativeInt,
  recentKills: nonNegativeInt,
});

// The type annotation fails the build if the schema and the shared SystemActivityResponse drift apart.
const systemActivityResponseSchema: z.ZodType<SystemActivityResponse> = z.object({
  systems: z.array(systemActivitySchema),
  observedAt: z.string(),
});

/** The activity API over HTTP, on the same origin. */
export class ActivityApiClient implements ActivityApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async systems(): Promise<ApiResult<SystemActivityResponse>> {
    try {
      const response = await this.fetchFn(ACTIVITY_SYSTEMS_PATH);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = systemActivityResponseSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
