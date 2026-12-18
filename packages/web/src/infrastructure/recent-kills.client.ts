import {
  resolveRelation,
  resolveStandingBand,
} from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import type { BrowserRecentKills } from "../application/activity-api.port";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { ApiResult } from "../application/map-api.port";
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
