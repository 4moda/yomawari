import { z } from "zod";
import type { LatestSnapshotRow } from "../application/latest-snapshot.port";
import { newerPublishedKill } from "../application/system-kill-assembly.usecase";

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

const SNAPSHOT_TIMEOUT_MS = 10_000;
const PREVIEW_MAX_ROWS = 50;

/** No polling, cookie renewal, redirects or classification in the isolated preview. */
export async function loadLatestSnapshot(
  signal: AbortSignal,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<readonly LatestSnapshotRow[] | null> {
  try {
    const response = await fetchFn("/killmails/v1/latest.json", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS)]),
      cache: "no-store",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
    });
    if (!response.ok) return null;
    const { killmails } = latestSchema.parse(await response.json());
    const byId = new Map<number, (typeof killmails)[number]>();
    for (const entry of killmails) {
      const previous = byId.get(entry.id);
      if (previous === undefined || newerPublishedKill(entry, previous)) byId.set(entry.id, entry);
    }
    return [...byId.values()]
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.id - a.id)
      .slice(0, PREVIEW_MAX_ROWS)
      .map(({ id, systemId, occurredAt }) => ({ id, systemId, occurredAt }));
  } catch {
    return null;
  }
}
