import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import type { RecentKillsViewer } from "@yomawari/shared/domain/activity/recent-kills.service";
import {
  resolveRelation,
  resolveStandingBand,
} from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import { SYSTEM_KILLS_MAX, type SystemKillsResponse } from "@yomawari/shared/activity";
import { z } from "zod";
import {
  assembleSystemKills,
  newerPublishedKill,
} from "../application/system-kill-assembly.usecase";
import type { KillReportSession } from "../application/activity-api.port";
import type { ApiResult } from "../application/api-result.port";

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
const session = z.object({
  session: z.object({ characterId: id, createdAt: z.iso.datetime().optional() }).nullable(),
});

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

/** How the assembly of kills tells the viewer's friends and standings apart. */
export function toKillsViewer({
  characterId,
  affiliation,
  lists,
}: Awaited<ReturnType<typeof loadViewerStandingFor>>): RecentKillsViewer {
  return {
    characterId: characterId ?? null,
    relationOf: (who) => resolveRelation(affiliation, lists, who),
    bandOf: (who) => resolveStandingBand(affiliation, lists, who),
  };
}

export async function loadSystemKills(
  fetchFn: typeof fetch,
  systemId: number,
  viewer?: () => Awaited<ReturnType<typeof loadViewerStandingFor>>,
): Promise<ApiResult<SystemKillsResponse>> {
  try {
    const sessionResponse =
      viewer === undefined ? await fetchFn("/api/v1/sessions/current") : undefined;
    let renewal: Promise<Response> | undefined;
    const readFile = async (url: string) => {
      const response = await fetchFn(url);
      if (response.status !== 403) return response;
      // A cloud session refresh also renews the signed file cookie.
      renewal ??= fetchFn("/api/v1/sessions/current");
      const renewed = await renewal;
      return renewed.ok ? fetchFn(url) : response;
    };
    const [latestResponse, historyResponse] = await Promise.all([
      readFile("/killmails/v1/latest.json"),
      readFile(`/killmails/v1/systems/${String(systemId)}/history.json`),
    ]);
    if (
      (!latestResponse.ok && latestResponse.status !== 404) ||
      (!historyResponse.ok && historyResponse.status !== 404) ||
      sessionResponse?.ok === false
    )
      return { kind: "error", code: "unavailable" };
    const live = latestResponse.status === 404 ? null : latest.parse(await latestResponse.json());
    const saved =
      historyResponse.status === 404 ? null : history.parse(await historyResponse.json());
    if (saved !== null && saved.systemId !== systemId) throw new Error("Wrong system history");
    const standing =
      viewer?.() ??
      (sessionResponse === undefined ? null : await loadViewerStanding(fetchFn, sessionResponse));
    if (standing === null) throw new Error("Missing viewer");
    return { kind: "ok", value: projectSystemKills(systemId, saved, live, standing) };
  } catch {
    return { kind: "error", code: "unavailable" };
  }
}

/** Copy only identifiers used by selected kills, never enumerate the global catalogs. */
function selectedCatalog(
  kills: z.output<typeof kill>[],
  saved: Record<string, string>,
  live: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of kills) {
    for (const who of [entry.victim, ...entry.attackers]) {
      for (const id of [who.characterId, who.corporationId, who.allianceId, who.shipTypeId]) {
        if (id === null) continue;
        const value = live[id] ?? saved[id];
        if (value !== undefined) result[id] = value;
      }
    }
  }
  return result;
}

/** Same UTC, standing, coverage and ship/pod rules for HTTP and the shared live connection. */
function projectSystemKills(
  systemId: number,
  saved: z.output<typeof history> | null,
  live: z.output<typeof latest> | null,
  viewer: Awaited<ReturnType<typeof loadViewerStandingFor>>,
): SystemKillsResponse {
  const entries = [
    ...(saved?.killmails ?? []),
    ...(live?.killmails.filter((entry) => entry.systemId === systemId) ?? []),
  ];
  const kills = assembleSystemKills(
    systemId,
    entries,
    selectedCatalog(entries, saved?.names ?? {}, live?.names ?? {}),
    selectedCatalog(entries, saved?.tickers ?? {}, live?.tickers ?? {}),
    toKillsViewer(viewer),
  );
  const oldestShown = kills.length < SYSTEM_KILLS_MAX ? undefined : kills.at(-1)?.occurredAt;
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
      : kills.length < SYSTEM_KILLS_MAX
        ? "older"
        : null;
  return {
    systemId,
    kills,
    missing,
    personalized: viewer.personalized,
    observedAt: live?.generatedAt ?? new Date().toISOString(),
  };
}

/** One selected history per connection. Dispose this reader on gaps/reconnect/session changes. */
export function createLiveSystemKillsReader(
  fetchFn: typeof fetch,
  expectedSession: KillReportSession,
) {
  let selected:
    | {
        systemId: number;
        history: Promise<z.output<typeof history>>;
        projection?: {
          key: string;
          viewer: Awaited<ReturnType<typeof loadViewerStandingFor>>;
          value: SystemKillsResponse;
        };
      }
    | undefined;
  return (
      live: z.output<typeof latest>,
      getViewer:
        | Awaited<ReturnType<typeof loadViewerStandingFor>>
        | (() => Awaited<ReturnType<typeof loadViewerStandingFor>>),
    ) =>
    async (systemId: number, freshHistory = false): Promise<ApiResult<SystemKillsResponse>> => {
      if (freshHistory || selected?.systemId !== systemId) {
        const pending = (async () => {
          const signal = AbortSignal.timeout(10_000);
          const url = `/killmails/v1/systems/${String(systemId)}/history.json`;
          let response = await fetchFn(url, { signal });
          if (response.status === 403) {
            const renewed = await fetchFn("/api/v1/sessions/current", { signal });
            if (!renewed.ok) throw new Error("Session unavailable");
            const owner = session.parse(await renewed.json()).session;
            if (
              owner?.characterId !== expectedSession.characterId ||
              owner.createdAt !== expectedSession.createdAt
            )
              throw new Error("Session changed");
            response = await fetchFn(url, { signal });
          }
          if (response.status === 404)
            return { v: 1 as const, systemId, names: {}, tickers: {}, killmails: [] };
          if (!response.ok) throw new Error("History unavailable");
          const saved = history.parse(await response.json());
          if (saved.systemId !== systemId) throw new Error("Wrong system history");
          return saved;
        })();
        selected = { systemId, history: pending };
      }
      const request = selected;
      try {
        const saved = await request.history;
        const viewer = typeof getViewer === "function" ? getViewer() : getViewer;
        const relevant = live.killmails.filter((entry) => entry.systemId === systemId);
        const entriesForNames = [...saved.killmails, ...relevant];
        const local = {
          ...live,
          killmails: relevant,
          names: selectedCatalog(entriesForNames, saved.names, live.names),
          tickers: selectedCatalog(entriesForNames, saved.tickers, live.tickers),
        };
        // generatedAt still advances the UTC observation label, but unrelated publications do not
        // repeat assembly/standing resolution or replace the rendered kill rows.
        const key = JSON.stringify([
          saved.killmails,
          relevant,
          local.names,
          local.tickers,
          live.coverage,
        ]);
        const cached = request.projection;
        if (cached?.key === key && cached.viewer === viewer) {
          if (cached.value.observedAt !== live.generatedAt)
            cached.value = { ...cached.value, observedAt: live.generatedAt };
          return { kind: "ok", value: cached.value };
        }
        const result = projectSystemKills(systemId, saved, local, viewer);
        // Keep exactly the visible rows and their pods when they age out of the live snapshot.
        // This bounds retained kills and names without discarding an older history row.
        const ids = new Set(
          result.kills.flatMap((kill) =>
            kill.pod === null ? [kill.killmailId] : [kill.killmailId, kill.pod.killmailId],
          ),
        );
        const entries = [...saved.killmails, ...relevant].filter(
          (kill) => kill.systemId === systemId && ids.has(kill.id),
        );
        const byId = new Map<number, (typeof entries)[number]>();
        for (const entry of entries) {
          const previous = byId.get(entry.id);
          if (previous === undefined || newerPublishedKill(entry, previous))
            byId.set(entry.id, entry);
        }
        if (selected === request) {
          const retained = [...byId.values()];
          const retainedHistory = {
            ...saved,
            killmails: retained,
            names: selectedCatalog(retained, saved.names, local.names),
            tickers: selectedCatalog(retained, saved.tickers, local.tickers),
          };
          request.history = Promise.resolve(retainedHistory);
          request.projection = {
            key: JSON.stringify([retained, relevant, local.names, local.tickers, live.coverage]),
            viewer,
            value: result,
          };
        }
        return { kind: "ok", value: result };
      } catch {
        // Retain the failed read until the hook's bounded retry (freshHistory).
        // Unrelated live events must not turn a history outage into request-per-event retries.
        return { kind: "error", code: "unavailable" };
      }
    };
}
