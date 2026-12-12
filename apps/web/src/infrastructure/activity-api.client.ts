import {
  ACTIVITY_SYSTEM_ID_PARAM,
  ACTIVITY_SYSTEM_KILLS_PATH,
  ACTIVITY_SYSTEMS_PATH,
  type SystemActivityDto,
  type SystemActivityResponse,
  type SystemKillDto,
  type SystemKillsResponse,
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

const systemKillSchema: z.ZodType<SystemKillDto> = z.object({
  killmailId: z.number().int().positive(),
  occurredAt: z.iso.datetime(),
  victimShipName: z.string().nullable(),
  victimName: z.string().nullable(),
  victimCorporationName: z.string().nullable(),
  victimAllianceName: z.string().nullable(),
  attackerCount: nonNegativeInt,
  totalValue: z.number().min(0),
});

const systemKillsResponseSchema: z.ZodType<SystemKillsResponse> = z.object({
  systemId: z.number().int(),
  kills: z.array(systemKillSchema),
  missing: z.enum(["recent", "older"]).nullable(),
  observedAt: z.iso.datetime(),
});

/** The activity API over HTTP, on the same origin. */
export class ActivityApiClient implements ActivityApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  systems(): Promise<ApiResult<SystemActivityResponse>> {
    return this.get(ACTIVITY_SYSTEMS_PATH, systemActivityResponseSchema);
  }

  systemKills(systemId: number): Promise<ApiResult<SystemKillsResponse>> {
    const query = new URLSearchParams({ [ACTIVITY_SYSTEM_ID_PARAM]: String(systemId) });
    return this.get(`${ACTIVITY_SYSTEM_KILLS_PATH}?${query.toString()}`, systemKillsResponseSchema);
  }

  private async get<T>(url: string, schema: z.ZodType<T>): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(url);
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
