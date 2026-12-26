import { POD_WINDOW_MS } from "@yomawari/shared/domain/activity/pod-merge.service";
import type { BrowserRecentKills } from "../application/activity-api.port";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { ApiResult } from "../application/api-result.port";
import { assembleRecentKillsDto } from "../application/recent-kill-assembly.usecase";
import { loadViewerStanding, toKillsViewer } from "./system-kills.client";

const id = z.number().int().positive();
const participant = z.object({
  characterId: id.nullable(),
  corporationId: id.nullable(),
  allianceId: id.nullable(),
  shipTypeId: id.nullable(),
  shipGroupId: id.nullable(),
});
const kill = z.object({
  id,
  sequence: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime().optional(),
  cursor: z.number().int().nonnegative().optional(),
  systemId: id,
  occurredAt: z.iso.datetime(),
  totalValue: z.number().nonnegative(),
  victim: participant,
  attackers: z.array(participant),
});
export const latestSchema = z.object({
  v: z.literal(1),
  generatedAt: z.iso.datetime(),
  names: z.record(z.string(), z.string()),
  tickers: z.record(z.string(), z.string()),
  killmails: z.array(kill),
  coverage: z.object({
    since: z.iso.datetime(),
    collectingSince: z.iso.datetime(),
    updatedAt: z.iso.datetime().optional(),
    caughtUp: z.boolean(),
    blockedUntil: z.iso.datetime().nullable().optional(),
    gaps: z.array(z.object({ from: z.iso.datetime(), to: z.iso.datetime() })),
  }),
});

/** How long the poll of the recent kills waits: a request that hangs would stop the polling. */
const RECENT_KILLS_TIMEOUT_MS = 10_000;

export function readRecentKills(
  live: z.output<typeof latestSchema>,
  viewer: Awaited<ReturnType<typeof loadViewerStanding>>,
  minutes: ReportMinutes,
  serverNow: number,
): BrowserRecentKills {
  const cutoff = new Date(serverNow - minutes * 60_000);
  return {
    ...assembleRecentKillsDto(
      live.killmails,
      live.names,
      live.tickers,
      cutoff,
      toKillsViewer(viewer),
    ),
    since: live.coverage.since,
    personalized: viewer.personalized,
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
