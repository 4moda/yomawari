import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import { resolveStandingBand } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import type { SystemKillsResponse } from "@yomawari/shared/activity";
import { z } from "zod";
import { assembleSystemKills } from "../application/system-kill-assembly.usecase";
import type { ApiResult } from "../application/map-api.port";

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
  cursor: z.number().int().nonnegative().optional(),
  publishedAt: z.iso.datetime().optional(),
  systemId: id,
  occurredAt: z.iso.datetime(),
  totalValue: z.number().nonnegative(),
  victim: participant,
  attackers: z.array(participant),
});
const file = z.object({
  v: z.literal(1),
  names: z.record(z.string(), z.string()),
  tickers: z.record(z.string(), z.string()),
  killmails: z.array(kill),
});
const latest = file.extend({
  generatedAt: z.iso.datetime(),
  coverage: z.object({
    since: z.iso.datetime(),
    collectingSince: z.iso.datetime(),
    caughtUp: z.boolean(),
    gaps: z.array(z.object({ from: z.iso.datetime(), to: z.iso.datetime() })),
  }),
});
const history = file.extend({ systemId: id });
const kind = z.enum(["character", "corporation", "alliance"]);
const contacts = z.object({
  contactLists: z.array(
    z.object({
      source: kind,
      entries: z.array(
        z.object({ targetKind: kind, targetId: id, standing: z.number().min(-10).max(10) }),
      ),
    }),
  ),
});
const profile = z.object({ corporationId: id, allianceId: id.nullable() });
const session = z.object({ session: z.object({ characterId: id }).nullable() });

export async function loadViewerStanding(
  fetchFn: typeof fetch,
  sessionResponse: Response,
  signal?: AbortSignal,
) {
  const characterId = session.parse(await sessionResponse.json()).session?.characterId;
  return loadViewerStandingFor(fetchFn, characterId, signal);
}

export async function loadViewerStandingFor(
  fetchFn: typeof fetch,
  characterId: number | undefined,
  signal?: AbortSignal,
) {
  let affiliation = { corporationId: null as number | null, allianceId: null as number | null };
  let lists: ReturnType<typeof createContactList>[] = [];
  let personalized = false;
  if (characterId !== undefined) {
    let profileLoaded = false;
    try {
      const profileResponse = await fetchFn(`/api/v1/characters/${String(characterId)}`, {
        signal: signal ?? null,
      });
      if (profileResponse.ok) {
        affiliation = profile.parse(await profileResponse.json());
        profileLoaded = true;
      }
    } catch {
      // The kills remain useful when the profile cannot be read.
    }
    try {
      const contactsResponse = await fetchFn(
        `/api/v1/characters/${String(characterId)}/contact-lists`,
        { signal: signal ?? null },
      );
      if (contactsResponse.ok) {
        lists = contacts
          .parse(await contactsResponse.json())
          .contactLists.map((list) => createContactList(list.source, list.entries));
        personalized = profileLoaded;
      }
    } catch {
      // Own corporation and alliance can still be classified.
    }
  }
  return { characterId, affiliation, lists, personalized };
}

export async function loadSystemKills(
  fetchFn: typeof fetch,
  systemId: number,
): Promise<ApiResult<SystemKillsResponse>> {
  try {
    const sessionResponse = await fetchFn("/api/v1/sessions/current");
    const readFile = async (url: string) => {
      const response = await fetchFn(url);
      if (response.status !== 403) return response;
      // A cloud session refresh also renews the signed file cookie.
      const renewed = await fetchFn("/api/v1/sessions/current");
      return renewed.ok ? fetchFn(url) : response;
    };
    const [latestResponse, historyResponse] = await Promise.all([
      readFile("/killmails/v1/latest.json"),
      readFile(`/killmails/v1/systems/${String(systemId)}/history.json`),
    ]);
    if (
      (!latestResponse.ok && latestResponse.status !== 404) ||
      (!historyResponse.ok && historyResponse.status !== 404) ||
      !sessionResponse.ok
    )
      return { kind: "error", code: "unavailable" };
    const live = latestResponse.status === 404 ? null : latest.parse(await latestResponse.json());
    const saved =
      historyResponse.status === 404 ? null : history.parse(await historyResponse.json());
    if (saved !== null && saved.systemId !== systemId) throw new Error("Wrong system history");
    const { characterId, affiliation, lists, personalized } = await loadViewerStanding(
      fetchFn,
      sessionResponse,
    );
    const kills = assembleSystemKills(
      systemId,
      [...(saved?.killmails ?? []), ...(live?.killmails ?? [])],
      { ...saved?.names, ...live?.names },
      { ...saved?.tickers, ...live?.tickers },
      (victim) =>
        victim.characterId === characterId
          ? "friendly"
          : resolveStandingBand(affiliation, lists, victim),
    );
    const oldestShown = kills.length < 15 ? undefined : kills.at(-1)?.occurredAt;
    const coverage = live?.coverage;
    const hasGap =
      coverage?.gaps.some((gap) => oldestShown === undefined || gap.to >= oldestShown) ?? false;
    const missing =
      coverage === undefined ||
      !coverage.caughtUp ||
      hasGap ||
      (coverage.since > coverage.collectingSince &&
        (oldestShown === undefined || coverage.since > oldestShown))
        ? "recent"
        : kills.length < 15
          ? "older"
          : null;
    return {
      kind: "ok",
      value: {
        systemId,
        kills,
        missing,
        personalized,
        observedAt: live?.generatedAt ?? new Date().toISOString(),
      },
    };
  } catch {
    return { kind: "error", code: "unavailable" };
  }
}
