import { ACTIVITY_SOURCE_TOKEN } from "../application/activity/activity-source.port";
import { ENTITY_NAME_SOURCE_TOKEN } from "../application/activity/entity-name-source.port";
import { FRIEND_SOURCE_TOKEN, type FriendSource } from "../application/activity/friend-source.port";
import {
  GET_RECENT_KILLS_USECASE_TOKEN,
  GetRecentKillsUseCase,
} from "../application/activity/get-recent-kills.usecase";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "../application/activity/get-system-activity.usecase";
import {
  GET_SYSTEM_KILLS_USECASE_TOKEN,
  GetSystemKillsUseCase,
} from "../application/activity/get-system-kills.usecase";
import {
  KILLMAIL_SOURCE_TOKEN,
  type KillmailSource,
} from "../application/activity/killmail-source.port";
import {
  SHIP_GROUP_SOURCE_TOKEN,
  type ShipGroupSource,
} from "../application/activity/ship-group-source.port";
import { SYSTEM_KILL_SOURCE_TOKEN } from "../application/activity/system-kill-source.port";
import { classifyShipRole } from "../domain/activity/ship-role-classifier.service";
import { EsiActivityClient } from "../infrastructure/activity/esi-activity.client";
import { EsiNamesClient } from "../infrastructure/activity/esi-names.client";
import { EsiShipGroupsClient } from "../infrastructure/activity/esi-ship-groups.client";
import { ZkillboardSystemKillsClient } from "../infrastructure/activity/zkillboard-system-kills.client";
import {
  ZKILLBOARD_FEED_TOKEN,
  ZkillboardFeedClient,
} from "../infrastructure/activity/zkillboard-feed.client";
import {
  ACTIVITY_CONTROLLER_TOKEN,
  ActivityController,
} from "../presentation/activity/activity.controller";
import {
  GET_NEIGHBORHOOD_USECASE_TOKEN,
  GetNeighborhoodUseCase,
} from "../application/cartography/get-neighborhood.usecase";
import {
  JUMP_BRIDGES_USECASE_TOKEN,
  JumpBridgesUseCase,
} from "../application/cartography/jump-bridges.usecase";
import {
  SEARCH_SYSTEMS_USECASE_TOKEN,
  SearchSystemsUseCase,
} from "../application/cartography/search-systems.usecase";
import { JUMP_GRAPH_TOKEN, SDE_VERSION_TOKEN } from "../application/cartography/star-map.port";
import type { StarMap } from "../infrastructure/cartography/star-map.loader";
import {
  JUMP_BRIDGE_CONTROLLER_TOKEN,
  JumpBridgeController,
} from "../presentation/cartography/jump-bridge.controller";
import { MAP_CONTROLLER_TOKEN, MapController } from "../presentation/cartography/map.controller";
import {
  SYSTEM_CONTROLLER_TOKEN,
  SystemController,
} from "../presentation/cartography/system.controller";
import type { Container } from "../di/container";
import {
  CONTACTS_SOURCE_TOKEN,
  type ContactsSource,
} from "../application/diplomacy/contacts-source.port";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  GetSovereigntyRelationsUseCase,
} from "../application/diplomacy/get-sovereignty-relations.usecase";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../application/diplomacy/sovereignty-source.port";
import type { ContactList } from "../domain/diplomacy/contact-list.entity";
import {
  resolveRelation,
  type ViewerAffiliation,
} from "../domain/diplomacy/standing-resolver.service";
import {
  ESI_DIPLOMACY_CLIENT_TOKEN,
  EsiDiplomacyClient,
} from "../infrastructure/diplomacy/esi-diplomacy.client";
import {
  DIPLOMACY_CONTROLLER_TOKEN,
  DiplomacyController,
} from "../presentation/diplomacy/diplomacy.controller";
import {
  HEALTH_CONTROLLER_TOKEN,
  HealthController,
} from "../presentation/health/health.controller";
import {
  ESI_TOKEN_USECASE_TOKEN,
  EsiTokenUseCase,
} from "../application/identity/esi-token.usecase";
import { EVE_SSO_TOKEN, type EveSso } from "../application/identity/eve-sso.port";
import { LOGIN_USECASE_TOKEN, LoginUseCase } from "../application/identity/login.usecase";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SESSION_SECRETS_TOKEN } from "../application/identity/session-secrets.port";
import { SESSION_USECASE_TOKEN, SessionUseCase } from "../application/identity/session.usecase";
import { SETTINGS_USECASE_TOKEN, SettingsUseCase } from "../application/identity/settings.usecase";
import { NodeSessionSecrets } from "../infrastructure/identity/session-secrets.client";
import {
  AUTH_CONTROLLER_TOKEN,
  AUTH_WEB_URL_TOKEN,
  AuthController,
} from "../presentation/identity/auth.controller";
import {
  SETTINGS_CONTROLLER_TOKEN,
  SettingsController,
} from "../presentation/identity/settings.controller";
import {
  ANALYZE_LOCAL_USECASE_TOKEN,
  AnalyzeLocalUseCase,
} from "../application/local/analyze-local.usecase";
import {
  LOCAL_PILOT_LOOKUP_TOKEN,
  type LocalPilotLookup,
  type LocalViewerAuth,
} from "../application/local/local-pilot-lookup.port";
import type { LocalGangMatch, LocalPilotAssessment } from "../domain/local/local-assessment.value";
import { LOCAL_CONTROLLER_TOKEN, LocalController } from "../presentation/local/local.controller";
import {
  GET_PLAYER_LOCATION_USECASE_TOKEN,
  GetPlayerLocationUseCase,
} from "../application/location/get-player-location.usecase";
import { LOCATION_SOURCE_TOKEN } from "../application/location/location-source.port";
import { EsiLocationClient } from "../infrastructure/location/esi-location.client";
import {
  LOCATION_CONTROLLER_TOKEN,
  LocationController,
} from "../presentation/location/location.controller";
import { PILOT_SOURCE_TOKEN, type PilotSource } from "../application/pilot/pilot-source.port";
import { assessThreat } from "../domain/pilot/threat-assessor.service";
import { EsiPilotClient } from "../infrastructure/pilot/esi-pilot.client";
import type { CharacterId } from "../shared-kernel/character-id.value";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
} from "../application/threat/gang-kill-source.port";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  GetActiveGangsUseCase,
  type ActiveGang,
} from "../application/threat/get-active-gangs.usecase";
import { GANG_CAPABILITIES, type Capability } from "../domain/threat/gang.entity";
import {
  THREAT_CONTROLLER_TOKEN,
  ThreatController,
} from "../presentation/threat/threat.controller";

/** Runtime inputs shared across all storage/deployment environments. */
export interface CoreInputs {
  readonly starMap: StarMap;
  readonly sso: EveSso | null;
  readonly webUrl: string;
}

/**
 * Registers environment-independent dependencies (use cases, controllers, session secrets)
 * on the container. Storage repositories are registered separately by a storage registry.
 */
export function registerCore(container: Container, inputs: CoreInputs): void {
  // Cartography
  container.register(JUMP_GRAPH_TOKEN, { useValue: inputs.starMap.graph });
  container.register(SDE_VERSION_TOKEN, { useValue: inputs.starMap.sdeVersion });
  container.register(GET_NEIGHBORHOOD_USECASE_TOKEN, { useClass: GetNeighborhoodUseCase });
  container.register(JUMP_BRIDGES_USECASE_TOKEN, { useClass: JumpBridgesUseCase });
  container.register(SEARCH_SYSTEMS_USECASE_TOKEN, { useClass: SearchSystemsUseCase });
  container.register(MAP_CONTROLLER_TOKEN, { useClass: MapController });
  container.register(JUMP_BRIDGE_CONTROLLER_TOKEN, { useClass: JumpBridgeController });
  container.register(SYSTEM_CONTROLLER_TOKEN, { useClass: SystemController });

  // Identity
  container.register(EVE_SSO_TOKEN, { useValue: inputs.sso });
  container.register(AUTH_WEB_URL_TOKEN, { useValue: inputs.webUrl });
  container.register(SESSION_SECRETS_TOKEN, { useClass: NodeSessionSecrets });
  container.register(ESI_TOKEN_USECASE_TOKEN, { useClass: EsiTokenUseCase });
  container.register(LOGIN_USECASE_TOKEN, {
    useFactory: (c) => {
      const sso = c.resolve(EVE_SSO_TOKEN);
      if (sso === null) return null;
      return new LoginUseCase(
        sso,
        c.resolve(SESSION_REPOSITORY_TOKEN),
        c.resolve(SESSION_SECRETS_TOKEN),
        c.resolve(ESI_TOKEN_USECASE_TOKEN),
      );
    },
  });
  container.register(SESSION_USECASE_TOKEN, { useClass: SessionUseCase });
  container.register(SETTINGS_USECASE_TOKEN, { useClass: SettingsUseCase });
  container.register(AUTH_CONTROLLER_TOKEN, { useClass: AuthController });
  container.register(SETTINGS_CONTROLLER_TOKEN, { useClass: SettingsController });

  // Diplomacy — one shared EsiDiplomacyClient singleton backs both ports so caches are shared.
  container.register(ESI_DIPLOMACY_CLIENT_TOKEN, { useClass: EsiDiplomacyClient });
  container.register(SOVEREIGNTY_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(ESI_DIPLOMACY_CLIENT_TOKEN),
  });
  container.register(CONTACTS_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(ESI_DIPLOMACY_CLIENT_TOKEN),
  });
  container.register(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN, {
    useClass: GetSovereigntyRelationsUseCase,
  });
  container.register(DIPLOMACY_CONTROLLER_TOKEN, { useClass: DiplomacyController });

  // Activity
  container.register(ACTIVITY_SOURCE_TOKEN, { useClass: EsiActivityClient });
  // The feed collects killmails only after main.ts starts it.
  container.register(ZKILLBOARD_FEED_TOKEN, { useClass: ZkillboardFeedClient });
  container.register(KILLMAIL_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(ZKILLBOARD_FEED_TOKEN),
  });
  container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
    useClass: GetSystemActivityUseCase,
  });
  container.register(SYSTEM_KILL_SOURCE_TOKEN, { useClass: ZkillboardSystemKillsClient });
  container.register(ENTITY_NAME_SOURCE_TOKEN, { useClass: EsiNamesClient });
  container.register(GET_SYSTEM_KILLS_USECASE_TOKEN, { useClass: GetSystemKillsUseCase });
  container.register(SHIP_GROUP_SOURCE_TOKEN, { useClass: EsiShipGroupsClient });
  container.register(FRIEND_SOURCE_TOKEN, {
    useFactory: (c) => createFriendSource(c.resolve(CONTACTS_SOURCE_TOKEN)),
  });
  container.register(GET_RECENT_KILLS_USECASE_TOKEN, { useClass: GetRecentKillsUseCase });
  container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

  // Threat — composition bridges Activity killmails and Cartography system names into Threat ports.
  container.register(GANG_KILL_SOURCE_TOKEN, {
    useFactory: (c) =>
      createGangKillSource(c.resolve(KILLMAIL_SOURCE_TOKEN), c.resolve(SHIP_GROUP_SOURCE_TOKEN)),
  });
  container.register(THREAT_SYSTEM_NAME_LOOKUP_TOKEN, {
    useFactory: (c) => {
      const graph = c.resolve(JUMP_GRAPH_TOKEN);
      return { findSystemName: (id) => (graph.has(id) ? graph.system(id).name : null) };
    },
  });
  container.register(GET_ACTIVE_GANGS_USECASE_TOKEN, { useClass: GetActiveGangsUseCase });
  container.register(THREAT_CONTROLLER_TOKEN, { useClass: ThreatController });

  // Pilot & Local — composition bridges Local's lookup port to Pilot, Diplomacy, and Threat
  // without creating cross-context imports inside the contexts themselves.
  container.register(PILOT_SOURCE_TOKEN, { useClass: EsiPilotClient });
  container.register(LOCAL_PILOT_LOOKUP_TOKEN, {
    useFactory: (c) =>
      createLocalPilotLookup(
        c.resolve(PILOT_SOURCE_TOKEN),
        c.resolve(CONTACTS_SOURCE_TOKEN),
        c.resolve(GET_ACTIVE_GANGS_USECASE_TOKEN),
      ),
  });
  container.register(ANALYZE_LOCAL_USECASE_TOKEN, { useClass: AnalyzeLocalUseCase });
  container.register(LOCAL_CONTROLLER_TOKEN, { useClass: LocalController });

  // Location
  container.register(LOCATION_SOURCE_TOKEN, { useClass: EsiLocationClient });
  container.register(GET_PLAYER_LOCATION_USECASE_TOKEN, { useClass: GetPlayerLocationUseCase });
  container.register(LOCATION_CONTROLLER_TOKEN, { useClass: LocationController });

  // Health
  container.register(HEALTH_CONTROLLER_TOKEN, { useClass: HealthController });
}

const PILOT_LOOKUP_CONCURRENCY = 10;
const CAPABILITY_SET = new Set<string>(GANG_CAPABILITIES);

function isGangCapability(role: string): role is Capability {
  return CAPABILITY_SET.has(role);
}

function createGangKillSource(
  killmailSource: KillmailSource,
  shipGroupSource: ShipGroupSource,
): GangKillSource {
  return {
    async fetchKillObservations(since) {
      const kills = await killmailSource.fetchRecentKills(since);
      // Killmails carry only the ship type, and the capability follows from its group.
      // Only players' ships are looked up.
      const groups = await shipGroupSource.resolveShipGroups([
        ...new Set(
          kills.flatMap((kill) =>
            kill.attackers.flatMap(({ characterId, shipTypeId }) =>
              characterId !== null && shipTypeId !== null ? [shipTypeId] : [],
            ),
          ),
        ),
      ]);
      return kills.map((kill) => {
        const memberIds: CharacterId[] = [];
        const capabilities: Capability[] = [];
        for (const attacker of kill.attackers) {
          if (attacker.characterId === null) continue;
          memberIds.push(attacker.characterId);
          const groupId =
            attacker.shipTypeId === null ? undefined : groups.get(attacker.shipTypeId);
          if (groupId !== undefined) {
            const role = classifyShipRole(groupId);
            if (isGangCapability(role)) {
              capabilities.push(role);
            }
          }
        }
        return {
          systemId: kill.systemId,
          observedAt: kill.occurredAt,
          source: "killmail",
          memberIds,
          capabilities,
        };
      });
    },
  };
}

function createFriendSource(contactsSource: ContactsSource): FriendSource {
  return {
    async friendsOf(viewer) {
      const { affiliation, contacts, personalized } = await loadViewerContacts(
        contactsSource,
        viewer,
      );
      return {
        // Without a viewer the affiliation and the contacts are empty: nobody is friendly.
        isFriend: (player) => resolveRelation(affiliation, contacts, player) === "friendly",
        personalized,
      };
    },
  };
}

function createLocalPilotLookup(
  pilotSource: PilotSource,
  contactsSource: ContactsSource,
  getActiveGangs: GetActiveGangsUseCase,
): LocalPilotLookup {
  return {
    async lookupPilots(names, auth, now) {
      const [viewerContext, resolvedMap, activeGangs] = await Promise.all([
        loadViewerContacts(contactsSource, auth),
        pilotSource.resolveCharacterIds(names),
        loadActiveGangs(getActiveGangs),
      ]);

      const pilots = await mapWithConcurrency(names, PILOT_LOOKUP_CONCURRENCY, async (name) => {
        const resolved = resolvedMap.get(name.toLowerCase());
        if (resolved === undefined) {
          const assessment = assessThreat({
            relation: "neutral",
            profile: null,
            combatRecord: null,
            now,
          });
          return buildLocalPilot(name, null, null, null, "neutral", assessment);
        }

        const [profile, combatRecord] = await Promise.all([
          pilotSource.fetchPilotProfile(resolved.id),
          pilotSource.fetchCombatRecord(resolved.id),
        ]);
        const relation = viewerContext.personalized
          ? resolveRelation(viewerContext.affiliation, viewerContext.contacts, {
              characterId: resolved.id,
              corporationId: profile?.corporationId ?? null,
              allianceId: profile?.allianceId ?? null,
            })
          : "neutral";
        const assessment = assessThreat({ relation, profile, combatRecord, now });
        return buildLocalPilot(
          profile?.name ?? resolved.name,
          resolved.id,
          profile,
          combatRecord,
          relation,
          assessment,
        );
      });

      const gangs = matchActiveGangs(pilots, activeGangs);
      return { pilots, gangs, personalized: viewerContext.personalized };
    },
  };
}

async function loadActiveGangs(
  getActiveGangs: GetActiveGangsUseCase,
): Promise<readonly ActiveGang[]> {
  try {
    return (await getActiveGangs.execute()).gangs;
  } catch (error) {
    console.warn(`Could not load active gangs for local analysis: ${messageOf(error)}`);
    return [];
  }
}

function matchActiveGangs(
  pilots: readonly LocalPilotAssessment[],
  activeGangs: readonly ActiveGang[],
): LocalGangMatch[] {
  if (activeGangs.length === 0) return [];
  const nonFriendlyById = new Map<CharacterId, string>();
  for (const pilot of pilots) {
    if (pilot.relation !== "friendly" && pilot.characterId !== null) {
      nonFriendlyById.set(pilot.characterId, pilot.name);
    }
  }
  if (nonFriendlyById.size === 0) return [];

  const matches: LocalGangMatch[] = [];
  for (const gang of activeGangs) {
    const matchedNames: string[] = [];
    for (const memberId of gang.members) {
      const name = nonFriendlyById.get(memberId);
      if (name !== undefined) matchedNames.push(name);
    }
    if (matchedNames.length === 0) continue;
    matchedNames.sort();
    matches.push({
      gangId: gang.id,
      memberCount: gang.memberCount,
      matchedNames,
      lastSystemId: gang.lastSystemId,
      lastSystemName: gang.lastSystemName,
      lastSeenAt: gang.lastSeenAt,
      capabilities: gang.capabilities,
      confidence: gang.confidence,
    });
  }
  return matches;
}

async function loadViewerContacts(
  contactsSource: ContactsSource,
  auth: LocalViewerAuth | null,
): Promise<{
  readonly affiliation: ViewerAffiliation;
  readonly contacts: readonly ContactList[];
  readonly personalized: boolean;
}> {
  let affiliation: ViewerAffiliation = { corporationId: null, allianceId: null };
  if (auth === null) {
    return { affiliation, contacts: [], personalized: false };
  }
  try {
    affiliation = await contactsSource.fetchAffiliation(auth.characterId);
    const contacts = await contactsSource.fetchContacts({
      characterId: auth.characterId,
      affiliation,
      accessToken: auth.accessToken,
      scopes: auth.scopes,
    });
    return { affiliation, contacts, personalized: true };
  } catch (error) {
    // Never log accessToken; only character id and error message go into the warning.
    console.warn(
      `Could not load diplomacy contacts for character ${String(auth.characterId)}: ${messageOf(error)}`,
    );
    // The affiliation may be known even when the contacts are not.
    return { affiliation, contacts: [], personalized: false };
  }
}

function buildLocalPilot(
  name: string,
  characterId: LocalPilotAssessment["characterId"],
  profile: Awaited<ReturnType<PilotSource["fetchPilotProfile"]>>,
  combatRecord: Awaited<ReturnType<PilotSource["fetchCombatRecord"]>>,
  relation: LocalPilotAssessment["relation"],
  assessment: ReturnType<typeof assessThreat>,
): LocalPilotAssessment {
  return {
    name,
    characterId,
    corporationId: profile?.corporationId ?? null,
    allianceId: profile?.allianceId ?? null,
    securityStatus: profile?.securityStatus ?? null,
    birthday: profile?.birthday ?? null,
    isNpcCorp: profile?.isNpcCorp ?? null,
    kills: combatRecord?.kills ?? null,
    losses: combatRecord?.losses ?? null,
    recentKillCount72h: combatRecord?.recentKillCount72h ?? null,
    relation,
    classification: assessment.classification,
    reasons: assessment.reasons,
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
