import { ACTIVITY_SOURCE_TOKEN } from "../application/activity/activity-source.port";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "../application/activity/get-system-activity.usecase";
import { EsiActivityClient } from "../infrastructure/activity/esi-activity.client";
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
  GET_REFERENCE_DATA_TOKEN,
  GetReferenceDataUseCase,
} from "../application/diplomacy/get-reference-data.usecase";
import {
  REFERENCE_DATA_CONTROLLER_TOKEN,
  ReferenceDataController,
} from "../presentation/diplomacy/reference-data.controller";
import { ALLIANCE_SOURCE_TOKEN } from "../application/diplomacy/alliance-source.port";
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
  APP_VERSION_TOKEN,
  HEALTH_CONTROLLER_TOKEN,
  HealthController,
} from "../presentation/health/health.controller";
import {
  ESI_TOKEN_USECASE_TOKEN,
  EsiTokenUseCase,
} from "../application/identity/esi-token.usecase";
import { EVE_SSO_TOKEN, type EveSso } from "../application/identity/eve-sso.port";
import { CHARACTER_OWNER_REPOSITORY_TOKEN } from "../application/identity/character-owner-repository.port";
import { ConfirmCharacterOwnerUseCase } from "../application/identity/confirm-character-owner.usecase";
import { LOGIN_USECASE_TOKEN, LoginUseCase } from "../application/identity/login.usecase";
import { OWNED_DATA_LIFETIME_TOKEN } from "../application/identity/owned-data-lifetime.port";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SESSION_SECRETS_TOKEN } from "../application/identity/session-secrets.port";
import { SESSION_USECASE_TOKEN, SessionUseCase } from "../application/identity/session.usecase";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { TERMS_ACCEPTANCE_REPOSITORY_TOKEN } from "../application/identity/terms-acceptance-repository.port";
import { TERMS_USECASE_TOKEN, TermsUseCase } from "../application/identity/terms.usecase";
import {
  DELETE_SAVED_DATA_USECASE_TOKEN,
  DeleteSavedDataUseCase,
  OWNED_DATA_STORES_TOKEN,
} from "../application/identity/delete-saved-data.usecase";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import { TERMS_CONTROLLER_TOKEN, TermsController } from "../presentation/identity/terms.controller";
import {
  SAVED_DATA_CONTROLLER_TOKEN,
  SavedDataController,
} from "../presentation/identity/saved-data.controller";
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
import { PILOT_PROFILE_SOURCE_TOKEN } from "../application/diplomacy/pilot-profile-source.port";
import {
  ANSIBLEX_SOURCE_TOKEN,
  ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN,
} from "../application/cartography/ansiblex-source.port";
import {
  SYNC_ANSIBLEX_USECASE_TOKEN,
  SyncAnsiblexUseCase,
} from "../application/cartography/sync-ansiblex.usecase";
import { EsiAnsiblexClient } from "../infrastructure/cartography/jump-bridge/esi-ansiblex.client";
import { EsiPilotClient } from "../infrastructure/pilot/esi-pilot.client";

/** Runtime inputs shared across all storage/deployment environments. */
export interface CoreInputs {
  readonly starMap: StarMap;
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
  container.register(ANSIBLEX_SOURCE_TOKEN, { useClass: EsiAnsiblexClient });
  container.register(ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN, {
    useFactory: (c) => c.resolve(SOVEREIGNTY_SOURCE_TOKEN),
  });
  container.register(SYNC_ANSIBLEX_USECASE_TOKEN, { useClass: SyncAnsiblexUseCase });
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
      const owners = c.resolve(CHARACTER_OWNER_REPOSITORY_TOKEN);
      return new LoginUseCase(
        sso,
        c.resolve(SESSION_REPOSITORY_TOKEN),
        c.resolve(SESSION_SECRETS_TOKEN),
        c.resolve(ESI_TOKEN_USECASE_TOKEN),
        c.resolve(OWNED_DATA_LIFETIME_TOKEN),
        owners &&
          new ConfirmCharacterOwnerUseCase(owners, c.resolve(DELETE_SAVED_DATA_USECASE_TOKEN)),
      );
    },
  });
  container.register(SESSION_USECASE_TOKEN, { useClass: SessionUseCase });
  container.register(SETTINGS_USECASE_TOKEN, { useClass: SettingsUseCase });
  container.register(AUTH_CONTROLLER_TOKEN, { useClass: AuthController });
  container.register(SETTINGS_CONTROLLER_TOKEN, { useClass: SettingsController });
  container.register(TERMS_USECASE_TOKEN, { useClass: TermsUseCase });
  container.register(TERMS_CONTROLLER_TOKEN, { useClass: TermsController });
  // A new store of a character's own data must be added here, or its deletion is incomplete. The
  // terms come late: while they are there, the settings and their delete button can be reached. The
  // owner comes last: while it is there, a new owner's login deletes what a failure left.
  container.register(OWNED_DATA_STORES_TOKEN, {
    useFactory: (c) => {
      const owners = c.resolve(CHARACTER_OWNER_REPOSITORY_TOKEN);
      return [
        c.resolve(SETTINGS_REPOSITORY_TOKEN),
        c.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN),
        c.resolve(TERMS_ACCEPTANCE_REPOSITORY_TOKEN),
        ...(owners === null ? [] : [owners]),
      ];
    },
  });
  container.register(DELETE_SAVED_DATA_USECASE_TOKEN, { useClass: DeleteSavedDataUseCase });
  container.register(SAVED_DATA_CONTROLLER_TOKEN, { useClass: SavedDataController });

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
  container.register(GET_VIEWER_RELATIONS_USECASE_TOKEN, { useClass: GetViewerRelationsUseCase });
  container.register(GET_REFERENCE_DATA_TOKEN, { useClass: GetReferenceDataUseCase });
  container.register(REFERENCE_DATA_CONTROLLER_TOKEN, { useClass: ReferenceDataController });

  // Activity
  container.register(ACTIVITY_SOURCE_TOKEN, { useClass: EsiActivityClient });
  container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
    useClass: GetSystemActivityUseCase,
  });
  container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

  container.register(PILOT_PROFILE_SOURCE_TOKEN, { useClass: EsiPilotClient });

  // Location
  container.register(LOCATION_SOURCE_TOKEN, { useClass: EsiLocationClient });
  container.register(GET_PLAYER_LOCATION_USECASE_TOKEN, { useClass: GetPlayerLocationUseCase });
  container.register(LOCATION_CONTROLLER_TOKEN, { useClass: LocationController });

  // Game client — the systems it may target are the ones of the universe file.
  container.register(GAME_CLIENT_TOKEN, { useClass: EsiGameClient });
  container.register(KNOWN_TARGETS_TOKEN, { useFactory: (c) => c.resolve(JUMP_GRAPH_TOKEN) });
  container.register(CONTROL_GAME_CLIENT_USECASE_TOKEN, { useClass: ControlGameClientUseCase });
  container.register(GAME_CLIENT_CONTROLLER_TOKEN, { useClass: GameClientController });

  // Health
  container.register(APP_VERSION_TOKEN, { useValue: inputs.version ?? "dev" });
  container.register(HEALTH_CONTROLLER_TOKEN, { useClass: HealthController });
}
