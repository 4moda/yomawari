import {
  ACTIVITY_FILE_PATH,
  ACTIVITY_FORMAT_VERSION,
  type ActivityFile,
  type SystemActivityDto,
  type SystemKillsResponse,
} from "@yomawari/shared/activity";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { AuthApiClient } from "./auth-api.client";
import { DATA_FILE_KEEP_MS, keepAnswer } from "./kept-answer.client";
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
});

// The server has the same schema in activity-file.loader.ts; keep the two in step.
const activityFileSchema: z.ZodType<ActivityFile> = z.object({
  formatVersion: z.literal(ACTIVITY_FORMAT_VERSION),
  systemActivities: z.array(systemActivitySchema),
});

/** The activity API over HTTP, on the same origin. */
export class ActivityApiClient implements ActivityApi {
  /** One file for every system, so selecting another system does not load it again. */
  readonly systems = keepAnswer<ApiResult<ActivityFile>>(
    () => this.get(ACTIVITY_FILE_PATH, activityFileSchema),
    DATA_FILE_KEEP_MS,
    ({ kind }) => kind === "ok",
  );

  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly standings?: LocalStandingClient,
    private readonly takeInitialStream?: AuthApiClient["takeInitialStream"],
  ) {}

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
