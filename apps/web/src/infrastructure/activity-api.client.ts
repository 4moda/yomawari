import {
  ACTIVITY_RECENT_KILLS_PATH,
  ACTIVITY_SYSTEM_ID_PARAM,
  ACTIVITY_SYSTEM_KILLS_PATH,
  ACTIVITY_SYSTEMS_PATH,
  RECENT_KILL_MINUTES_PARAM,
  type KillRecordDto,
  type RecentKillDto,
  type RecentKillsResponse,
  type RecentPilotDto,
  type RecentPlayersDto,
  type SystemActivityDto,
  type SystemActivityResponse,
  type PodLossDto,
  type SystemKillDto,
  type SystemKillsResponse,
} from "@yomawari/shared/activity";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { ActivityApi } from "../application/activity-api.port";
import type { ApiResult } from "../application/map-api.port";

const nonNegativeInt = z.number().int().min(0);
const positiveInt = z.number().int().positive();
const victimStanding = z.enum(["friendly", "neutral", "bad", "terrible"]);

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

const podSchema: z.ZodType<PodLossDto> = z.object({
  killmailId: z.number().int().positive(),
  occurredAt: z.iso.datetime(),
  totalValue: z.number().min(0),
});

const systemKillSchema: z.ZodType<SystemKillDto> = z.object({
  killmailId: z.number().int().positive(),
  occurredAt: z.iso.datetime(),
  victimShipTypeId: positiveInt.nullable(),
  victimShipName: z.string().nullable(),
  victimCharacterId: positiveInt.nullable(),
  victimName: z.string().nullable(),
  victimCorporationId: positiveInt.nullable(),
  victimCorporationName: z.string().nullable(),
  victimAllianceId: positiveInt.nullable(),
  victimAllianceName: z.string().nullable(),
  victimTicker: z.string().nullable(),
  victimStanding,
  attackerShipTypeId: z.number().int().positive().nullable(),
  attackerShipName: z.string().nullable(),
  attackerCount: nonNegativeInt,
  totalValue: z.number().min(0),
  pod: podSchema.nullable(),
});

const systemKillsResponseSchema: z.ZodType<SystemKillsResponse> = z.object({
  systemId: z.number().int(),
  kills: z.array(systemKillSchema),
  missing: z.enum(["recent", "older"]).nullable(),
  personalized: z.boolean(),
  observedAt: z.iso.datetime(),
});

const recentPilotSchema: z.ZodType<RecentPilotDto> = z.object({
  characterId: positiveInt,
  name: z.string().nullable(),
  corporationId: positiveInt.nullable(),
  corporationName: z.string().nullable(),
  allianceId: positiveInt.nullable(),
  allianceName: z.string().nullable(),
  shipTypeId: positiveInt.nullable(),
  shipGroupId: positiveInt.nullable(),
  shipName: z.string().nullable(),
  killmailId: positiveInt,
  lastSeenAt: z.iso.datetime(),
  friendly: z.boolean(),
});

const recentPlayersShape = {
  playerCount: nonNegativeInt,
  friendlyCount: nonNegativeInt,
  ships: z.array(
    z.object({
      shipGroupId: positiveInt.nullable(),
      shipTypeId: positiveInt.nullable(),
      shipName: z.string().nullable(),
      count: nonNegativeInt,
      friendlyCount: nonNegativeInt,
    }),
  ),
  pilots: z.array(recentPilotSchema),
};
const recentPlayersSchema: z.ZodType<RecentPlayersDto> = z.object(recentPlayersShape);

const recentKillSchema: z.ZodType<RecentKillDto> = z.object({
  killmailId: positiveInt,
  systemId: z.number().int(),
  occurredAt: z.iso.datetime(),
  victimCharacterId: positiveInt.nullable(),
  victimName: z.string().nullable(),
  victimCorporationName: z.string().nullable(),
  victimAllianceId: positiveInt.nullable(),
  victimAllianceName: z.string().nullable(),
  victimShipTypeId: positiveInt.nullable(),
  victimShipGroupId: positiveInt.nullable(),
  victimShipName: z.string().nullable(),
  killCount: nonNegativeInt,
  newestKillAt: z.iso.datetime(),
  attackers: recentPlayersSchema,
  losses: z.object({ ...recentPlayersShape, latestAt: z.iso.datetime().nullable() }),
});

const killParticipantShape = {
  characterId: positiveInt.nullable(),
  name: z.string().nullable(),
  corporationId: positiveInt.nullable(),
  corporationName: z.string().nullable(),
  allianceId: positiveInt.nullable(),
  allianceName: z.string().nullable(),
  shipTypeId: positiveInt.nullable(),
  shipGroupId: positiveInt.nullable(),
  shipName: z.string().nullable(),
};

const killCombatantShape = { ...killParticipantShape, ticker: z.string().nullable() };

const killRecordSchema: z.ZodType<KillRecordDto> = z.object({
  killmailId: positiveInt,
  systemId: z.number().int(),
  occurredAt: z.iso.datetime(),
  pod: podSchema.nullable(),
  victim: z.object({ ...killCombatantShape, standing: victimStanding }),
  attackers: z.object({
    playerCount: nonNegativeInt,
    ships: z.array(
      z.object({
        shipGroupId: positiveInt.nullable(),
        shipTypeId: positiveInt.nullable(),
        shipName: z.string().nullable(),
        count: nonNegativeInt,
      }),
    ),
    friendlyCount: nonNegativeInt,
    pilots: z.array(z.object({ ...killCombatantShape, friendly: z.boolean() })),
  }),
});

const recentKillsResponseSchema: z.ZodType<RecentKillsResponse> = z.object({
  kills: z.array(recentKillSchema),
  records: z.array(killRecordSchema),
  recordsTruncated: z.boolean(),
  since: z.iso.datetime(),
  truncated: z.boolean(),
  personalized: z.boolean(),
  observedAt: z.iso.datetime(),
});

/** How long the poll of the recent kills waits: a request that hangs would stop the polling. */
const RECENT_KILLS_TIMEOUT_MS = 10_000;
/**
 * The same for a system's kills, which the server may take longer over (it waits its turn at
 * zKillboard). Below the reload interval, so that a hanging reload shows as failed.
 */
const SYSTEM_KILLS_TIMEOUT_MS = 30_000;

/** The activity API over HTTP, on the same origin. */
export class ActivityApiClient implements ActivityApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  systems(): Promise<ApiResult<SystemActivityResponse>> {
    return this.get(ACTIVITY_SYSTEMS_PATH, systemActivityResponseSchema);
  }

  recentKills(minutes: ReportMinutes): Promise<ApiResult<RecentKillsResponse>> {
    const query = new URLSearchParams({ [RECENT_KILL_MINUTES_PARAM]: String(minutes) });
    return this.get(
      `${ACTIVITY_RECENT_KILLS_PATH}?${query.toString()}`,
      recentKillsResponseSchema,
      { signal: AbortSignal.timeout(RECENT_KILLS_TIMEOUT_MS) },
    );
  }

  systemKills(systemId: number): Promise<ApiResult<SystemKillsResponse>> {
    const query = new URLSearchParams({ [ACTIVITY_SYSTEM_ID_PARAM]: String(systemId) });
    return this.get(
      `${ACTIVITY_SYSTEM_KILLS_PATH}?${query.toString()}`,
      systemKillsResponseSchema,
      {
        signal: AbortSignal.timeout(SYSTEM_KILLS_TIMEOUT_MS),
      },
    );
  }

  private async get<T>(
    url: string,
    schema: z.ZodType<T>,
    init?: RequestInit,
  ): Promise<ApiResult<T>> {
    try {
      const response = await (init ? this.fetchFn(url, init) : this.fetchFn(url));
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) {
        const { code, retryAt } = body.error;
        return { kind: "error", code, ...(retryAt === undefined ? {} : { retryAt }) };
      }
      const parsed = schema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
