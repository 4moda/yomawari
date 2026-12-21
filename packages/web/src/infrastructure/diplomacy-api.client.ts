import { resolveRelation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import {
  DIPLOMACY_SOVEREIGNTY_PATH,
  type SovereigntyHolderResponse,
  type SovereigntyRelationsResponse,
} from "@yomawari/shared/diplomacy";
import { z } from "zod";
import type { DiplomacyApi } from "../application/diplomacy-api.port";
import type { ApiResult } from "../application/map-api.port";
import type { LocalStandingClient } from "./local-standing.client";
import { loadViewerStanding } from "./system-kills.client";

const sovereignty = z.object({
  sovereignties: z.array(
    z.object({
      systemId: z.number().int(),
      allianceId: z.number().int().nullable(),
      corporationId: z.number().int().nullable(),
      factionId: z.number().int().nullable(),
    }),
  ),
});
const alliances = z.object({
  alliances: z.array(z.object({ id: z.number().int(), name: z.string(), ticker: z.string() })),
});

// A browser disk-cache hit may already have used most of max-age.
function expiresAt(headers: Headers, started: number): number {
  const control = headers.get("cache-control") ?? "";
  if (/\bno-(?:cache|store)\b/i.test(control)) return 0;
  const seconds = Number(/(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(control)?.[1] ?? 0);
  const date = Date.parse(headers.get("date") ?? "");
  const age = Number(headers.get("age") ?? 0);
  return Math.min(Number.isFinite(date) ? date : started, started - age * 1000) + seconds * 1000;
}

type Entry<T> = { until: number; result: Promise<T> };

export class DiplomacyApiClient implements DiplomacyApi {
  private sessionEnd = Infinity;
  private systems = new Map<string, Entry<z.output<typeof sovereignty>>>();
  private names = new Map<string, Entry<z.output<typeof alliances>>>();

  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly standings?: Pick<LocalStandingClient, "current">,
  ) {}

  resetSession(expires: number): void {
    this.sessionEnd = expires;
    this.systems = new Map();
    this.names = new Map();
  }

  private read<T>(cache: Map<string, Entry<T>>, url: string, schema: z.ZodType<T>): Promise<T> {
    const started = Date.now();
    const cached = cache.get(url);
    if (cached && started < cached.until) return cached.result;
    const entry: Entry<T> = {
      until: this.sessionEnd,
      result: this.fetchFn(url)
        .then(async (response) => {
          if (!response.ok) throw new Error("Reference data unavailable");
          const data = schema.parse(await response.json());
          entry.until = Math.min(entry.until, expiresAt(response.headers, started));
          if (!(Date.now() < entry.until)) cache.delete(url);
          return data;
        })
        .catch((error: unknown) => {
          if (cache.get(url) === entry) cache.delete(url);
          throw error;
        }),
    };
    cache.set(url, entry);
    return entry.result;
  }

  private async viewer() {
    const current = this.standings?.current();
    if (current) return current;
    const session = await this.fetchFn("/api/v1/sessions/current");
    if (!session.ok) throw new Error("Session unavailable");
    return loadViewerStanding(this.fetchFn, session);
  }

  async sovereignty(): Promise<ApiResult<SovereigntyRelationsResponse>> {
    try {
      if (Date.now() >= this.sessionEnd) return { kind: "error", code: "unauthorized" };
      const systems = this.systems;
      const [{ sovereignties: holders }, viewer] = await Promise.all([
        this.read(systems, DIPLOMACY_SOVEREIGNTY_PATH, sovereignty),
        this.viewer(),
      ]);
      if (systems !== this.systems || Date.now() >= this.sessionEnd)
        return { kind: "error", code: "unauthorized" };
      return {
        kind: "ok",
        value: {
          systems: holders.map((holder) => ({
            systemId: holder.systemId,
            relation: resolveRelation(viewer.affiliation, viewer.lists, holder),
          })),
          personalized: viewer.personalized,
        },
      };
    } catch {
      return { kind: "error", code: "unavailable" };
    }
  }

  async holder(systemId: number): Promise<ApiResult<SovereigntyHolderResponse>> {
    try {
      if (Date.now() >= this.sessionEnd) return { kind: "error", code: "unauthorized" };
      const systems = this.systems;
      const data = await this.read(systems, DIPLOMACY_SOVEREIGNTY_PATH, sovereignty);
      if (systems !== this.systems || Date.now() >= this.sessionEnd)
        return { kind: "error", code: "unauthorized" };
      const holder = data.sovereignties.find((item) => item.systemId === systemId);
      if (holder?.allianceId == null) return { kind: "ok", value: { holder: null } };
      const names = await this.read(
        this.names,
        `/api/v1/alliances?id=${String(holder.allianceId)}`,
        alliances,
      );
      if (systems !== this.systems || Date.now() >= this.sessionEnd)
        return { kind: "error", code: "unauthorized" };
      const alliance = names.alliances.find((item) => item.id === holder.allianceId);
      return {
        kind: "ok",
        value: {
          holder:
            alliance === undefined
              ? null
              : { allianceId: alliance.id, name: alliance.name, ticker: alliance.ticker },
        },
      };
    } catch {
      return { kind: "error", code: "unavailable" };
    }
  }
}
