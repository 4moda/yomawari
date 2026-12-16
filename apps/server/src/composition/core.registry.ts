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
import { KILLMAIL_FILES_TOKEN } from "../application/activity/killmail-files.port";
import { PrepareKillmailFiles } from "../application/activity/prepare-killmail-files.usecase";
import { KNOWN_SYSTEM_SOURCE_TOKEN } from "../application/activity/known-system-source.port";
import { SHIP_GROUP_SOURCE_TOKEN } from "../application/activity/ship-group-source.port";
import { SYSTEM_KILL_SOURCE_TOKEN } from "../application/activity/system-kill-source.port";
import { TICKER_SOURCE_TOKEN } from "../application/activity/ticker-source.port";
import { EsiTickersClient } from "../infrastructure/activity/esi-tickers.client";
import { classifyShipRole } from "@yomawari/domain/activity/ship-role-classifier.service";
import { EsiActivityClient } from "../infrastructure/activity/esi-activity.client";
import { EsiNamesClient } from "../infrastructure/activity/esi-names.client";
import { EsiShipGroupsClient } from "../infrastructure/activity/esi-ship-groups.client";
import { ZkillboardSystemKillsClient } from "../infrastructure/activity/zkillboard-system-kills.client";
import { EventEmitter } from "node:events";
import { createToken } from "../di/token";
import {
  RUN_KILLMAIL_FEED_TOKEN,
  RunKillmailFeed,
} from "../application/activity/run-killmail-feed.usecase";
import { R2z2StateRepository } from "../infrastructure/activity/r2z2-state.repository";
import { ZkillboardFeedClient } from "../infrastructure/activity/zkillboard-feed.client";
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
import { ALLIANCE_SOURCE_TOKEN } from "../application/diplomacy/alliance-source.port";
import {
  GET_SOVEREIGNTY_HOLDER_USECASE_TOKEN,
  GetSovereigntyHolderUseCase,
} from "../application/diplomacy/get-sovereignty-holder.usecase";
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
  APP_VERSION_TOKEN,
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
import { LOCAL_AFFILIATION_SOURCE_TOKEN } from "../application/local/local-affiliation-source.port";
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
import {
  CONTROL_GAME_CLIENT_USECASE_TOKEN,
  ControlGameClientUseCase,
} from "../application/game-client/control-game-client.usecase";
import {
  GAME_CLIENT_TOKEN,
  KNOWN_TARGETS_TOKEN,
} from "../application/game-client/game-client.port";
import { EsiGameClient } from "../infrastructure/game-client/esi-game-client.client";
import {
  GAME_CLIENT_CONTROLLER_TOKEN,
  GameClientController,
} from "../presentation/game-client/game-client.controller";
import { PILOT_SOURCE_TOKEN } from "../application/pilot/pilot-source.port";
import { assessThreat } from "@yomawari/domain/pilot/threat-assessor.service";
import { EsiPilotClient } from "../infrastructure/pilot/esi-pilot.client";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
} from "../application/threat/gang-kill-source.port";
import { GANG_FRIEND_SOURCE_TOKEN } from "../application/threat/gang-friend-source.port";
import { GANG_INTEL_SOURCE_TOKEN } from "../application/threat/gang-intel-source.port";
import { GANG_SHIP_SOURCE_TOKEN } from "../application/threat/gang-ship-source.port";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  GetActiveGangsUseCase,
} from "../application/threat/get-active-gangs.usecase";
import {
  THREAT_CONTROLLER_TOKEN,
  ThreatController,
} from "../presentation/threat/threat.controller";

import { INGEST_AUTHENTICATOR_TOKEN } from "../application/ingestion/ingest-authenticator.port";
import {
  INGEST_EVENTS_USECASE_TOKEN,
  IngestEventsUseCase,
} from "../application/ingestion/ingest-events.usecase";
import { INTEL_CHANNEL_SOURCE_TOKEN } from "../application/ingestion/intel-channel-source.port";
import { INTEL_MESSAGE_SINK_TOKEN } from "../application/ingestion/intel-message-sink.port";
import { SEEN_LINE_REPOSITORY_TOKEN } from "../application/ingestion/seen-line-repository.port";
import {
  INTEL_INTERPRETER_TOKEN,
  RECEIVE_INTEL_USECASE_TOKEN,
  ReceiveIntelUseCase,
} from "../application/intel/receive-intel.usecase";
import { CHARACTER_NAME_SOURCE_TOKEN } from "../application/intel/character-name-source.port";
import {
  GET_INTEL_REPORTS_USECASE_TOKEN,
  GetIntelReportsUseCase,
} from "../application/intel/get-intel-reports.usecase";
import {
  GET_INTEL_SIGHTINGS_USECASE_TOKEN,
  GetIntelSightingsUseCase,
} from "../application/intel/get-intel-sightings.usecase";
import { INTEL_DIRECTORY_TOKEN } from "../application/intel/intel-directory.port";
import { INTEL_FRIEND_SOURCE_TOKEN } from "../application/intel/intel-friend-source.port";
import { INTEL_REPORT_REPOSITORY_TOKEN } from "../application/intel/intel-report-repository.port";
import { SPEAKER_REPORT_REPOSITORY_TOKEN } from "../application/intel/speaker-report-repository.port";
import { createIntelDictionary } from "@yomawari/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/domain/intel/intel-interpreter.service";
import { MemorySeenLineRepository } from "../infrastructure/ingestion/memory-seen-line.repository";
import { EsiCharacterNamesClient } from "../infrastructure/intel/esi-character-names.client";
import { EsiAffiliationClient } from "../infrastructure/intel/esi-affiliation.client";
import { MemoryIntelReportRepository } from "../infrastructure/intel/memory-intel-report.repository";
import { MemorySpeakerReportRepository } from "../infrastructure/intel/memory-speaker-report.repository";
import type { ShipNames } from "../infrastructure/intel/ship-name.loader";
import { INTEL_CONTROLLER_TOKEN, IntelController } from "../presentation/intel/intel.controller";
import {
  INGEST_CONTROLLER_TOKEN,
  IngestController,
} from "../presentation/ingestion/ingest.controller";

/** Runtime inputs shared across all storage/deployment environments. */
export const KILLMAIL_EVENTS_TOKEN = createToken<EventEmitter>("activity.KillmailEvents");

export interface CoreInputs {
  readonly starMap: StarMap;
  readonly ships: readonly ShipNames[];
  readonly sso: EveSso | null;
  readonly webUrl: string;
  readonly version?: string;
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
  container.register(ALLIANCE_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(ESI_DIPLOMACY_CLIENT_TOKEN),
  });
  container.register(GET_SOVEREIGNTY_HOLDER_USECASE_TOKEN, {
    useClass: GetSovereigntyHolderUseCase,
  });
  container.register(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN, {
    useClass: GetSovereigntyRelationsUseCase,
  });
  container.register(GET_VIEWER_RELATIONS_USECASE_TOKEN, { useClass: GetViewerRelationsUseCase });
  container.register(DIPLOMACY_CONTROLLER_TOKEN, { useClass: DiplomacyController });

  // Activity
  container.register(ACTIVITY_SOURCE_TOKEN, { useClass: EsiActivityClient });
  // The feed collects killmails only after main.ts starts it.
  container.register(KILLMAIL_EVENTS_TOKEN, { useFactory: () => new EventEmitter() });
  container.register(RUN_KILLMAIL_FEED_TOKEN, {
    useFactory: (c) => {
      const events = c.resolve(KILLMAIL_EVENTS_TOKEN);
      return new RunKillmailFeed(
        new ZkillboardFeedClient(),
        new R2z2StateRepository(":memory:"),
        {
          publish: (event, file) => {
            events.emit("killmail.observed", event, file);
          },
        },
        undefined,
        new PrepareKillmailFiles(
          c.resolve(ENTITY_NAME_SOURCE_TOKEN),
          c.resolve(TICKER_SOURCE_TOKEN),
          c.resolve(SHIP_GROUP_SOURCE_TOKEN),
        ),
      );
    },
  });
  container.register(KILLMAIL_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(RUN_KILLMAIL_FEED_TOKEN),
  });
  container.register(KILLMAIL_FILES_TOKEN, {
    useFactory: (c) => c.resolve(RUN_KILLMAIL_FEED_TOKEN),
  });
  container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
    useClass: GetSystemActivityUseCase,
  });
  container.register(SYSTEM_KILL_SOURCE_TOKEN, { useClass: ZkillboardSystemKillsClient });
  container.register(ENTITY_NAME_SOURCE_TOKEN, { useClass: EsiNamesClient });
  container.register(GET_SYSTEM_KILLS_USECASE_TOKEN, { useClass: GetSystemKillsUseCase });
  container.register(KNOWN_SYSTEM_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(JUMP_GRAPH_TOKEN),
  });
  container.register(SHIP_GROUP_SOURCE_TOKEN, { useClass: EsiShipGroupsClient });
  container.register(TICKER_SOURCE_TOKEN, { useClass: EsiTickersClient });
  container.register(FRIEND_SOURCE_TOKEN, {
    useFactory: (c) => {
      const relations = c.resolve(GET_VIEWER_RELATIONS_USECASE_TOKEN);
      return { friendsOf: (viewer) => relations.execute(viewer) };
    },
  });
  container.register(GET_RECENT_KILLS_USECASE_TOKEN, { useClass: GetRecentKillsUseCase });
  container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

  // Threat — composition bridges Activity kills and ship roles, Cartography system names, the
  // owner's Intel sightings and Diplomacy's friends into Threat ports.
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
  container.register(GANG_INTEL_SOURCE_TOKEN, {
    useFactory: (c) => {
      const sightings = c.resolve(GET_INTEL_SIGHTINGS_USECASE_TOKEN);
      return { fetchIntel: (ownerId) => sightings.execute(ownerId) };
    },
  });
  container.register(GANG_FRIEND_SOURCE_TOKEN, {
    useFactory: (c) => {
      const relations = c.resolve(GET_VIEWER_RELATIONS_USECASE_TOKEN);
      return { friendsOf: (viewer) => relations.execute(viewer) };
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
      return { fetchActiveGangs: async (viewer) => (await activeGangs.execute(viewer)).gangs };
    },
  });
  container.register(LOCAL_AFFILIATION_SOURCE_TOKEN, {
    useFactory: (c) => {
      const names = c.resolve(ENTITY_NAME_SOURCE_TOKEN);
      const tickers = c.resolve(TICKER_SOURCE_TOKEN);
      return {
        affiliationsOf: async (corporationIds, allianceIds) => {
          const [named, tagged] = await Promise.all([
            names.resolveNames([...corporationIds, ...allianceIds]),
            tickers.loadTickers(corporationIds, allianceIds),
          ]);
          return { names: named, tickers: tagged };
        },
      };
    },
  });
  container.register(LOCAL_PILOT_LOOKUP_TOKEN, { useClass: LookupLocalPilotsUseCase });
  container.register(ANALYZE_LOCAL_USECASE_TOKEN, { useClass: AnalyzeLocalUseCase });
  container.register(LOCAL_CONTROLLER_TOKEN, { useClass: LocalController });

  // Location
  container.register(LOCATION_SOURCE_TOKEN, { useClass: EsiLocationClient });
  container.register(GET_PLAYER_LOCATION_USECASE_TOKEN, { useClass: GetPlayerLocationUseCase });
  container.register(LOCATION_CONTROLLER_TOKEN, { useClass: LocationController });

  // Game client — the systems it may target are the ones of the universe file.
  container.register(GAME_CLIENT_TOKEN, { useClass: EsiGameClient });
  container.register(KNOWN_TARGETS_TOKEN, { useFactory: (c) => c.resolve(JUMP_GRAPH_TOKEN) });
  container.register(CONTROL_GAME_CLIENT_USECASE_TOKEN, { useClass: ControlGameClientUseCase });
  container.register(GAME_CLIENT_CONTROLLER_TOKEN, { useClass: GameClientController });

  // Intel — kept in memory only, whatever the storage (docs/domain/contexts.md).
  container.register(INTEL_INTERPRETER_TOKEN, {
    useFactory: (c) =>
      new IntelInterpreter(
        createIntelDictionary(
          c.resolve(JUMP_GRAPH_TOKEN).systems(),
          inputs.ships.map(({ id, names }) => ({ id, names: [names.en, names.ja, names.zh] })),
        ),
      ),
  });
  container.register(SPEAKER_REPORT_REPOSITORY_TOKEN, { useClass: MemorySpeakerReportRepository });
  container.register(CHARACTER_NAME_SOURCE_TOKEN, { useClass: EsiCharacterNamesClient });
  container.register(INTEL_REPORT_REPOSITORY_TOKEN, { useClass: MemoryIntelReportRepository });
  container.register(RECEIVE_INTEL_USECASE_TOKEN, { useClass: ReceiveIntelUseCase });
  // Intel's ports are bridged to Activity (names, ship groups) and Diplomacy (friends).
  container.register(INTEL_DIRECTORY_TOKEN, {
    useFactory: (c) => {
      const affiliations = new EsiAffiliationClient();
      const names = c.resolve(ENTITY_NAME_SOURCE_TOKEN);
      const shipGroups = c.resolve(SHIP_GROUP_SOURCE_TOKEN);
      const tickers = c.resolve(TICKER_SOURCE_TOKEN);
      return {
        knownTickers: (corporationIds, allianceIds) =>
          tickers.knownTickers(corporationIds, allianceIds),
        affiliationsOf: (ids) => affiliations.affiliationsOf(ids),
        resolveNames: (ids) => names.resolveNames(ids),
        resolveShipGroups: (ids) => shipGroups.resolveShipGroups(ids),
      };
    },
  });
  container.register(INTEL_FRIEND_SOURCE_TOKEN, {
    useFactory: (c) => {
      const relations = c.resolve(GET_VIEWER_RELATIONS_USECASE_TOKEN);
      return { friendsOf: (viewer) => relations.execute(viewer) };
    },
  });
  container.register(GET_INTEL_REPORTS_USECASE_TOKEN, { useClass: GetIntelReportsUseCase });
  container.register(GET_INTEL_SIGHTINGS_USECASE_TOKEN, { useClass: GetIntelSightingsUseCase });
  container.register(INTEL_CONTROLLER_TOKEN, { useClass: IntelController });

  // Ingestion — composition bridges its ports to Identity and Intel.
  container.register(INGEST_AUTHENTICATOR_TOKEN, {
    useFactory: (c) => {
      const sessions = c.resolve(SESSION_USECASE_TOKEN);
      return {
        authenticate: async ({ sessionSecret }) => {
          const session = await sessions.current(sessionSecret);
          return session === null ? null : { characterId: session.characterId };
        },
      };
    },
  });
  container.register(INTEL_CHANNEL_SOURCE_TOKEN, {
    useFactory: (c) => {
      const settings = c.resolve(SETTINGS_USECASE_TOKEN);
      return {
        channelsOf: async (characterId) =>
          (await settings.getForCharacter(characterId)).intelChannels,
      };
    },
  });
  container.register(INTEL_MESSAGE_SINK_TOKEN, {
    useFactory: (c) => {
      const intel = c.resolve(RECEIVE_INTEL_USECASE_TOKEN);
      return {
        receive: async (ownerId, messages) => {
          await intel.execute(ownerId, messages);
        },
      };
    },
  });
  container.register(SEEN_LINE_REPOSITORY_TOKEN, { useClass: MemorySeenLineRepository });
  container.register(INGEST_EVENTS_USECASE_TOKEN, { useClass: IngestEventsUseCase });
  container.register(INGEST_CONTROLLER_TOKEN, { useClass: IngestController });

  // Health
  container.register(APP_VERSION_TOKEN, { useValue: inputs.version ?? "dev" });
  container.register(HEALTH_CONTROLLER_TOKEN, { useClass: HealthController });
}
