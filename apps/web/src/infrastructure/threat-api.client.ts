import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  THREAT_GANGS_PATH,
  type GangDto,
  type GangSightingDto,
  type GangsResponse,
} from "@yomawari/shared/threat";
import { z } from "zod";
import type { ApiResult } from "../application/map-api.port";
import type { ThreatApi } from "../application/threat-api.port";

const gangCapabilitySchema = z.enum([
  "interdictor",
  "heavyInterdictor",
  "blackOps",
  "cyno",
  "capital",
]);

const gangSightingSchema: z.ZodType<GangSightingDto> = z.object({
  systemId: z.number().int(),
  systemName: z.string().nullable(),
  observedAt: z.string(),
  source: z.enum(["killmail", "intel", "local"]),
});

const gangSchema: z.ZodType<GangDto> = z.object({
  id: z.string(),
  memberCount: z.number().int().min(1),
  memberIds: z.array(z.number().int()),
  lastSystemId: z.number().int(),
  lastSystemName: z.string().nullable(),
  lastSeenAt: z.string(),
  lastSource: z.enum(["killmail", "intel", "local"]),
  capabilities: z.array(gangCapabilitySchema),
  confidence: z.number().min(0).max(1),
  sightings: z.array(gangSightingSchema),
});

// The type annotation fails the build if the schema and the shared GangsResponse drift apart.
const gangsResponseSchema: z.ZodType<GangsResponse> = z.object({
  gangs: z.array(gangSchema),
  observedAt: z.string(),
});

/** The threat gangs API over HTTP, on the same origin. */
export class ThreatApiClient implements ThreatApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async gangs(): Promise<ApiResult<GangsResponse>> {
    try {
      const response = await this.fetchFn(THREAT_GANGS_PATH);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = gangsResponseSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
