import type { GangsResponse } from "@yomawari/shared/threat";
import { assembleGangs } from "../application/gang-assembly.usecase";
import type { IntelApi } from "../application/intel-api.port";
import type { ApiResult } from "../application/api-result.port";
import type { ThreatApi } from "../application/threat-api.port";
import { latestSchema } from "./recent-kills.client";
import { loadViewerStanding } from "./system-kills.client";
import { UniverseFileClient } from "./universe-file.client";

const GANGS_TIMEOUT_MS = 10_000;

/** Builds active gangs locally from the same published kills and private intel as the map. */
export class ThreatApiClient implements ThreatApi {
  constructor(
    private readonly intel: IntelApi,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  async gangs(characterId?: number): Promise<ApiResult<GangsResponse>> {
    try {
      const signal = AbortSignal.timeout(GANGS_TIMEOUT_MS);
      const readLatest = async () => {
        const response = await this.fetchFn("/killmails/v1/latest.json", { signal });
        if (response.status !== 403) return response;
        const renewed = await this.fetchFn("/api/v1/sessions/current", { signal });
        return renewed.ok ? this.fetchFn("/killmails/v1/latest.json", { signal }) : response;
      };
      const [session, response, universe, result] = await Promise.all([
        this.fetchFn("/api/v1/sessions/current", { signal }),
        readLatest(),
        new UniverseFileClient(this.fetchFn).load(signal),
        characterId === undefined ? null : this.intel.reports(30, characterId),
      ]);
      if (!session.ok || !response.ok) return { kind: "error", code: "unavailable" };
      const live = latestSchema.parse(await response.json());
      const now = new Date();
      if (live.coverage.blockedUntil && Date.parse(live.coverage.blockedUntil) > now.getTime())
        return { kind: "error", code: "unavailable" };
      const viewer = await loadViewerStanding(this.fetchFn, session, signal);
      if (characterId !== undefined && viewer.characterId !== characterId)
        return { kind: "error", code: "unauthorized" };
      const systemNames = new Map(universe.systems.map((s) => [s.id, s.name]));
      const value = assembleGangs({
        entries: live.killmails,
        intel: result?.kind === "ok" ? result.value : null,
        systemNames,
        observedAt: now,
        viewer,
      });
      return { kind: "ok", value };
    } catch {
      return { kind: "error", code: "unavailable" };
    }
  }
}
