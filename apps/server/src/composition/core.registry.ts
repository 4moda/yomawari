import { ACTIVITY_SOURCE_TOKEN } from "../application/activity/activity-source.port";
import { ENTITY_NAME_SOURCE_TOKEN } from "../application/activity/entity-name-source.port";
import { FRIEND_SOURCE_TOKEN } from "../application/activity/friend-source.port";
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
import { KILLMAIL_SOURCE_TOKEN } from "../application/activity/killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN } from "../application/activity/ship-group-source.port";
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
import { CONTACTS_SOURCE_TOKEN } from "../application/diplomacy/contacts-source.port";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  GetSovereigntyRelationsUseCase,
} from "../application/diplomacy/get-sovereignty-relations.usecase";
import {
  GET_VIEWER_RELATIONS_USECASE_TOKEN,
  GetViewerRelationsUseCase,
} from "../application/diplomacy/get-viewer-relations.usecase";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../application/diplomacy/sovereignty-source.port";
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
import { LOCAL_GANG_SOURCE_TOKEN } from "../application/local/local-gang-source.port";
import { LOCAL_PILOT_LOOKUP_TOKEN } from "../application/local/local-pilot-lookup.port";
import { LOCAL_PILOT_SOURCE_TOKEN } from "../application/local/local-pilot-source.port";
import { LOCAL_RELATION_SOURCE_TOKEN } from "../application/local/local-relation-source.port";
import { LookupLocalPilotsUseCase } from "../application/local/lookup-local-pilots.usecase";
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
import { PILOT_SOURCE_TOKEN } from "../application/pilot/pilot-source.port";
import { assessThreat } from "../domain/pilot/threat-assessor.service";
import { EsiPilotClient } from "../infrastructure/pilot/esi-pilot.client";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
} from "../application/threat/gang-kill-source.port";
import { GANG_SHIP_SOURCE_TOKEN } from "../application/threat/gang-ship-source.port";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  GetActiveGangsUseCase,
} from "../application/threat/get-active-gangs.usecase";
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
  container.register(GET_VIEWER_RELATIONS_USECASE_TOKEN, { useClass: GetViewerRelationsUseCase });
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
    useFactory: (c) => {
      const relations = c.resolve(GET_VIEWER_RELATIONS_USECASE_TOKEN);
      return { friendsOf: (viewer) => relations.execute(viewer) };
    },
  });
  container.register(GET_RECENT_KILLS_USECASE_TOKEN, { useClass: GetRecentKillsUseCase });
  container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

  // Threat — composition bridges Activity kills and ship roles, and Cartography system names,
  // into Threat ports.
  container.register(GANG_KILL_SOURCE_TOKEN, {
    useFactory: (c) => {
      const killmails = c.resolve(KILLMAIL_SOURCE_TOKEN);
      return { fetchKills: (since) => killmails.fetchRecentKills(since) };
    },
  });
  container.register(GANG_SHIP_SOURCE_TOKEN, {
    useFactory: (c) => {
      const shipGroups = c.resolve(SHIP_GROUP_SOURCE_TOKEN);
      return {
        resolveShipGroups: (shipTypeIds) => shipGroups.resolveShipGroups(shipTypeIds),
        roleOfShipGroup: (groupId) => classifyShipRole(groupId),
      };
    },
  });
  container.register(THREAT_SYSTEM_NAME_LOOKUP_TOKEN, {
    useFactory: (c) => {
      const graph = c.resolve(JUMP_GRAPH_TOKEN);
      return { findSystemName: (id) => (graph.has(id) ? graph.system(id).name : null) };
    },
  });
  container.register(GET_ACTIVE_GANGS_USECASE_TOKEN, { useClass: GetActiveGangsUseCase });
  container.register(THREAT_CONTROLLER_TOKEN, { useClass: ThreatController });

  // Pilot & Local — composition bridges Local's ports to Pilot, Diplomacy, and Threat
  // without creating cross-context imports inside the contexts themselves.
  container.register(PILOT_SOURCE_TOKEN, { useClass: EsiPilotClient });
  container.register(LOCAL_PILOT_SOURCE_TOKEN, {
    useFactory: (c) => {
      const pilots = c.resolve(PILOT_SOURCE_TOKEN);
      return {
        resolveCharacterIds: (names) => pilots.resolveCharacterIds(names),
        fetchPilotProfile: (characterId) => pilots.fetchPilotProfile(characterId),
        fetchCombatRecord: (characterId) => pilots.fetchCombatRecord(characterId),
        assessThreat: (query) => assessThreat(query),
      };
    },
  });
  container.register(LOCAL_RELATION_SOURCE_TOKEN, {
    useFactory: (c) => {
      const relations = c.resolve(GET_VIEWER_RELATIONS_USECASE_TOKEN);
      return { relationsOf: (viewer) => relations.execute(viewer) };
    },
  });
  container.register(LOCAL_GANG_SOURCE_TOKEN, {
    useFactory: (c) => {
      const activeGangs = c.resolve(GET_ACTIVE_GANGS_USECASE_TOKEN);
      return { fetchActiveGangs: async () => (await activeGangs.execute()).gangs };
    },
  });
  container.register(LOCAL_PILOT_LOOKUP_TOKEN, { useClass: LookupLocalPilotsUseCase });
  container.register(ANALYZE_LOCAL_USECASE_TOKEN, { useClass: AnalyzeLocalUseCase });
  container.register(LOCAL_CONTROLLER_TOKEN, { useClass: LocalController });

  // Location
  container.register(LOCATION_SOURCE_TOKEN, { useClass: EsiLocationClient });
  container.register(GET_PLAYER_LOCATION_USECASE_TOKEN, { useClass: GetPlayerLocationUseCase });
  container.register(LOCATION_CONTROLLER_TOKEN, { useClass: LocationController });

  // Health
  container.register(HEALTH_CONTROLLER_TOKEN, { useClass: HealthController });
}
