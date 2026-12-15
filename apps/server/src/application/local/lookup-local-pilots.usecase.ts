import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  matchActiveGangs,
  type LocalActiveGang,
} from "@yomawari/domain/local/gang-matcher.service";
import type {
  LocalPilotAssessment,
  LocalRelation,
} from "@yomawari/domain/local/local-assessment.value";
import {
  LOCAL_AFFILIATION_SOURCE_TOKEN,
  type LocalAffiliationSource,
} from "./local-affiliation-source.port";
import { LOCAL_GANG_SOURCE_TOKEN, type LocalGangSource } from "./local-gang-source.port";
import type {
  LocalPilotLookup,
  LocalPilotLookupResult,
  LocalViewerAuth,
} from "./local-pilot-lookup.port";
import {
  LOCAL_PILOT_SOURCE_TOKEN,
  type LocalCombatRecord,
  type LocalPilotProfile,
  type LocalPilotSource,
  type LocalThreat,
} from "./local-pilot-source.port";
import {
  LOCAL_RELATION_SOURCE_TOKEN,
  type LocalRelationSource,
  type LocalViewerRelations,
} from "./local-relation-source.port";

const PILOT_LOOKUP_CONCURRENCY = 10;

/**
 * Looks up and assesses the pilots of a Local snapshot, and matches the non-friendly ones against
 * the active gangs. A name that cannot be resolved is neutral, and so is everyone when the
 * viewer's relations are not known. Without gang data the lookup answers with no gangs.
 */
@injectable()
export class LookupLocalPilotsUseCase implements LocalPilotLookup {
  constructor(
    @inject(LOCAL_PILOT_SOURCE_TOKEN) private readonly pilotSource: LocalPilotSource,
    @inject(LOCAL_RELATION_SOURCE_TOKEN) private readonly relationSource: LocalRelationSource,
    @inject(LOCAL_GANG_SOURCE_TOKEN) private readonly gangSource: LocalGangSource,
    @inject(LOCAL_AFFILIATION_SOURCE_TOKEN)
    private readonly affiliationSource: LocalAffiliationSource,
  ) {}

  async lookupPilots(
    names: readonly string[],
    auth: LocalViewerAuth | null,
    now: Date,
  ): Promise<LocalPilotLookupResult> {
    const [relations, resolvedMap, activeGangs] = await Promise.all([
      this.relationSource.relationsOf(auth),
      this.pilotSource.resolveCharacterIds(names),
      this.loadActiveGangs(auth),
    ]);

    const pilots = await mapWithConcurrency(names, PILOT_LOOKUP_CONCURRENCY, async (name) => {
      const resolved = resolvedMap.get(name.toLowerCase());
      if (resolved === undefined) {
        const threat = this.pilotSource.assessThreat({
          relation: "neutral",
          profile: null,
          combatRecord: null,
          now,
        });
        return buildLocalPilot(name, null, null, null, "neutral", threat);
      }
      return this.assessPilot(resolved, relations, now);
    });

    const gangs = matchActiveGangs(pilots, activeGangs);
    return {
      pilots: await this.withAffiliations(pilots),
      gangs,
      personalized: relations.personalized,
    };
  }

  /** Adds the names and the ticker: the alliance's, else the corporation's. Asked once for all. */
  private async withAffiliations(
    pilots: readonly LocalPilotAssessment[],
  ): Promise<LocalPilotAssessment[]> {
    const idsOf = (key: "corporationId" | "allianceId") => [
      ...new Set(pilots.flatMap((pilot) => pilot[key] ?? [])),
    ];
    const { names, tickers } = await this.affiliationSource.affiliationsOf(
      idsOf("corporationId"),
      idsOf("allianceId"),
    );
    return pilots.map((pilot) => ({
      ...pilot,
      corporationName: names.get(pilot.corporationId ?? 0) ?? null,
      allianceName: names.get(pilot.allianceId ?? 0) ?? null,
      ticker: tickers.get(pilot.allianceId ?? pilot.corporationId ?? 0) ?? null,
    }));
  }

  private async assessPilot(
    resolved: { readonly id: CharacterId; readonly name: string },
    relations: LocalViewerRelations,
    now: Date,
  ): Promise<LocalPilotAssessment> {
    const [profile, combatRecord] = await Promise.all([
      this.pilotSource.fetchPilotProfile(resolved.id),
      this.pilotSource.fetchCombatRecord(resolved.id),
    ]);
    const relation = relations.personalized
      ? relations.relationOf({
          characterId: resolved.id,
          corporationId: profile?.corporationId ?? null,
          allianceId: profile?.allianceId ?? null,
        })
      : "neutral";
    const threat = this.pilotSource.assessThreat({ relation, profile, combatRecord, now });
    return buildLocalPilot(
      profile?.name ?? resolved.name,
      resolved.id,
      profile,
      combatRecord,
      relation,
      threat,
    );
  }

  private async loadActiveGangs(
    viewer: LocalViewerAuth | null,
  ): Promise<readonly LocalActiveGang[]> {
    try {
      return await this.gangSource.fetchActiveGangs(viewer);
    } catch (error) {
      console.warn(`Could not load active gangs for local analysis: ${messageOf(error)}`);
      return [];
    }
  }
}

function buildLocalPilot(
  name: string,
  characterId: CharacterId | null,
  profile: LocalPilotProfile | null,
  combatRecord: LocalCombatRecord | null,
  relation: LocalRelation,
  threat: LocalThreat,
): LocalPilotAssessment {
  return {
    name,
    characterId,
    corporationId: profile?.corporationId ?? null,
    allianceId: profile?.allianceId ?? null,
    corporationName: null,
    allianceName: null,
    ticker: null,
    securityStatus: profile?.securityStatus ?? null,
    birthday: profile?.birthday ?? null,
    isNpcCorp: profile?.isNpcCorp ?? null,
    kills: combatRecord?.kills ?? null,
    losses: combatRecord?.losses ?? null,
    recentKillCount72h: combatRecord?.recentKillCount72h ?? null,
    relation,
    classification: threat.classification,
    reasons: threat.reasons,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index] as T);
    }
  };
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
