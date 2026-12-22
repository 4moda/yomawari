import {
  ACTIVITY_SYSTEMS_PATH,
  type SystemActivityDto,
  type SystemActivityResponse,
  type SystemKillsResponse,
} from "@yomawari/shared/activity";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { AuthApiClient } from "./auth-api.client";
import { subscribeKillReports } from "./killmail-connection.client";
import { loadRecentKills } from "./recent-kills.client";
import { type LocalStandingClient, NEUTRAL_STANDING } from "./local-standing.client";
import { loadSystemKills } from "./system-kills.client";
import type { ActivityApi, BrowserRecentKills } from "../application/activity-api.port";
import type { ApiResult } from "../application/api-result.port";

const nonNegativeInt = z.number().int().min(0);

const systemActivitySchema: z.ZodType<SystemActivityDto> = z.object({
  systemId: z.number().int(),
  shipJumps: nonNegativeInt,
  shipKills: nonNegativeInt,
  podKills: nonNegativeInt,
  npcKills: nonNegativeInt,
  observedAt: z.iso.datetime(),
});

// The type annotation fails the build if the schema and the shared SystemActivityResponse drift apart.
const systemActivityResponseSchema: z.ZodType<SystemActivityResponse> = z.object({
  systemActivities: z.array(systemActivitySchema),
});

/** The activity API over HTTP, on the same origin. */
export class ActivityApiClient implements ActivityApi {
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly standings?: LocalStandingClient,
    private readonly takeInitialStream?: AuthApiClient["takeInitialStream"],
  ) {}

  systems(): Promise<ApiResult<SystemActivityResponse>> {
    return this.get(ACTIVITY_SYSTEMS_PATH, systemActivityResponseSchema);
  }

  recentKills(minutes: ReportMinutes): Promise<ApiResult<BrowserRecentKills>> {
    return loadRecentKills(this.fetchFn, minutes);
  }

  subscribeKillReports(...[session, receive]: Parameters<ActivityApi["subscribeKillReports"]>) {
    return subscribeKillReports(
      this.fetchFn,
      session,
      receive,
      this.standings,
      this.takeInitialStream,
    );
  }

  systemKills(systemId: number): Promise<ApiResult<SystemKillsResponse>> {
    const standings = this.standings;
    return loadSystemKills(
      this.fetchFn,
      systemId,
      standings === undefined ? undefined : () => standings.current() ?? NEUTRAL_STANDING,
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
