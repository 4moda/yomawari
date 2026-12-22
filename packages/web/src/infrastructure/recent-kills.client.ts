import { POD_WINDOW_MS } from "@yomawari/shared/domain/activity/pod-merge.service";
import {
  resolveRelation,
  resolveStandingBand,
} from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import type { BrowserRecentKills } from "../application/activity-api.port";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { ApiResult } from "../application/api-result.port";
import { assembleRecentKillsDto } from "../application/recent-kill-assembly.usecase";
import { loadViewerStanding } from "./system-kills.client";
import { latestSchema } from "./latest-snapshot.client";

export { latestSchema } from "./latest-snapshot.client";

/** How long the poll of the recent kills waits: a request that hangs would stop the polling. */
const RECENT_KILLS_TIMEOUT_MS = 10_000;

export function readRecentKills(
  live: z.output<typeof latestSchema>,
  { characterId, affiliation, lists, personalized }: Awaited<ReturnType<typeof loadViewerStanding>>,
  minutes: ReportMinutes,
  serverNow: number,
): BrowserRecentKills {
  const cutoff = new Date(serverNow - minutes * 60_000);
  return {
    ...assembleRecentKillsDto(live.killmails, live.names, live.tickers, cutoff, {
      characterId: characterId ?? null,
      relationOf: (who) => resolveRelation(affiliation, lists, who),
      bandOf: (who) => resolveStandingBand(affiliation, lists, who),
    }),
    since: live.coverage.since,
    personalized,
    observedAt: live.generatedAt,
  };
}

/**
 * One projection for one immutable snapshot and standing answer. The assembler's time-dependent
 * operations only cross the visible cutoff and the earlier ship/pod lookback cutoff. At equality
 * both boundaries still include the kill. A corrected clock may move backwards and re-admit it.
 */
export function createRecentKillsReader(
  live: Parameters<typeof readRecentKills>[0],
  viewer: Parameters<typeof readRecentKills>[1],
): (minutes: ReportMinutes, serverNow: number) => BrowserRecentKills {
  let cached:
    | {
        readonly minutes: ReportMinutes;
        readonly at: number;
        readonly through: number;
        readonly value: BrowserRecentKills;
      }
    | undefined;
  return (minutes, serverNow) => {
    if (cached?.minutes === minutes && serverNow >= cached.at && serverNow <= cached.through)
      return cached.value;
    const windowMs = minutes * 60_000;
    let through = Number.POSITIVE_INFINITY;
    for (const { occurredAt } of live.killmails) {
      const leavesWindow = Date.parse(occurredAt) + windowMs;
      const leavesLookback = leavesWindow + POD_WINDOW_MS;
      if (leavesWindow >= serverNow && leavesWindow < through) through = leavesWindow;
      if (leavesLookback >= serverNow && leavesLookback < through) through = leavesLookback;
    }
    const value = readRecentKills(live, viewer, minutes, serverNow);
    cached = { minutes, at: serverNow, through, value };
    return value;
  };
}

/** The stream requires the cursor; the existing polling client accepts older files without it. */
export const streamSnapshotSchema = latestSchema.extend({
  lastSequence: z.number().int().nonnegative(),
  lastCursor: z.number().int().nonnegative().optional(),
});

export async function loadRecentKills(
  fetchFn: typeof fetch,
  minutes: ReportMinutes,
): Promise<ApiResult<BrowserRecentKills>> {
  try {
    const signal = AbortSignal.timeout(RECENT_KILLS_TIMEOUT_MS);
    const readLatest = async () => {
      const response = await fetchFn("/killmails/v1/latest.json", { signal });
      if (response.status !== 403) return response;
      // A cloud session refresh also renews the signed file cookie.
      const renewed = await fetchFn("/api/v1/sessions/current", { signal });
      return renewed.ok ? fetchFn("/killmails/v1/latest.json", { signal }) : response;
    };
    const [sessionResponse, latestResponse] = await Promise.all([
      fetchFn("/api/v1/sessions/current", { signal }),
      readLatest(),
    ]);
    if (!sessionResponse.ok || !latestResponse.ok) {
      return { kind: "error", code: "unavailable" };
    }
    const live = latestSchema.parse(await latestResponse.json());
    const blockedUntil = live.coverage.blockedUntil ?? null;
    if (blockedUntil !== null && Date.parse(blockedUntil) > Date.parse(live.generatedAt)) {
      return { kind: "error", code: "unavailable", retryAt: blockedUntil };
    }
    const viewer = await loadViewerStanding(fetchFn, sessionResponse, signal);
    return {
      kind: "ok",
      value: readRecentKills(live, viewer, minutes, Date.parse(live.generatedAt)),
    };
  } catch {
    return { kind: "error", code: "unavailable" };
  }
}
