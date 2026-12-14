import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  LOCAL_ANALYZE_PATH,
  type LocalAnalyzeResponse,
  type LocalGangMatchDto,
  type LocalPilotDto,
} from "@yomawari/shared/local";
import { z } from "zod";
import type { LocalApi } from "../application/local-api.port";
import type { ApiResult } from "../application/map-api.port";

const nonNegativeInt = z.number().int().min(0);

const threatReasonSchema = z.enum([
  "hostileStanding",
  "lowSecurityStatus",
  "highKillRatio",
  "recentKills",
  "moreLossesThanKills",
  "youngCharacter",
  "npcCorpLowKills",
]);

const localPilotSchema: z.ZodType<LocalPilotDto> = z.object({
  name: z.string(),
  characterId: z.number().int().nullable(),
  corporationId: z.number().int().nullable(),
  allianceId: z.number().int().nullable(),
  corporationName: z.string().nullable(),
  allianceName: z.string().nullable(),
  ticker: z.string().nullable(),
  securityStatus: z.number().nullable(),
  birthday: z.string().nullable(),
  isNpcCorp: z.boolean().nullable(),
  kills: nonNegativeInt.nullable(),
  losses: nonNegativeInt.nullable(),
  recentKillCount72h: nonNegativeInt.nullable(),
  relation: z.enum(["friendly", "neutral", "hostile"]),
  classification: z.enum(["hunter", "prey", "unknown"]),
  reasons: z.array(threatReasonSchema),
});

const gangCapabilitySchema = z.enum([
  "interdictor",
  "heavyInterdictor",
  "blackOps",
  "cyno",
  "capital",
]);

const localGangMatchSchema: z.ZodType<LocalGangMatchDto> = z.object({
  gangId: z.string(),
  memberCount: nonNegativeInt,
  matchedNames: z.array(z.string()),
  lastSystemId: z.number().int(),
  lastSystemName: z.string().nullable(),
  lastSeenAt: z.string(),
  lastSource: z.enum(["killmail", "intel", "local"]),
  capabilities: z.array(gangCapabilitySchema),
  confidence: z.number().min(0).max(1),
});

// The type annotation fails the build if the schema and the shared LocalAnalyzeResponse drift apart.
const localAnalyzeResponseSchema: z.ZodType<LocalAnalyzeResponse> = z.object({
  verdict: z.enum(["safe", "caution", "leave"]),
  reasons: z.array(
    z.enum(["hostilePresent", "hunterPresent", "gangMemberPresent", "unknownPilotPresent"]),
  ),
  pilots: z.array(localPilotSchema),
  gangs: z.array(localGangMatchSchema),
  personalized: z.boolean(),
  analyzedAt: z.string(),
});

/** The local chat analysis API over HTTP, on the same origin (the session cookie goes with it). */
export class LocalApiClient implements LocalApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async analyze(text: string): Promise<ApiResult<LocalAnalyzeResponse>> {
    try {
      const response = await this.fetchFn(LOCAL_ANALYZE_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = localAnalyzeResponseSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
