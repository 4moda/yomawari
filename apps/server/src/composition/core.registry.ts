import { ACTIVITY_SOURCE_TOKEN } from "../activity/application/activity-source.port";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "../activity/application/get-system-activity.usecase";
import { KILLMAIL_SOURCE_TOKEN } from "../activity/application/killmail-source.port";
import { EsiActivityClient } from "../activity/infrastructure/esi-activity.client";
import { ZkillboardClient } from "../activity/infrastructure/zkillboard.client";
import {
  ACTIVITY_CONTROLLER_TOKEN,
  ActivityController,
} from "../activity/presentation/activity.controller";
import {
  GET_NEIGHBORHOOD_USECASE_TOKEN,
  GetNeighborhoodUseCase,
} from "../cartography/application/get-neighborhood.usecase";
import {
  JUMP_BRIDGES_USECASE_TOKEN,
  JumpBridgesUseCase,
} from "../cartography/application/jump-bridges.usecase";
import {
  SEARCH_SYSTEMS_USECASE_TOKEN,
  SearchSystemsUseCase,
} from "../cartography/application/search-systems.usecase";
import { JUMP_GRAPH_TOKEN, SDE_VERSION_TOKEN } from "../cartography/application/star-map.port";
import type { StarMap } from "../cartography/infrastructure/star-map.loader";
import {
  JUMP_BRIDGE_CONTROLLER_TOKEN,
  JumpBridgeController,
} from "../cartography/presentation/jump-bridge.controller";
import { MAP_CONTROLLER_TOKEN, MapController } from "../cartography/presentation/map.controller";
import {
  SYSTEM_CONTROLLER_TOKEN,
  SystemController,
} from "../cartography/presentation/system.controller";
import type { Container } from "../di/container";
import { CONTACTS_SOURCE_TOKEN } from "../diplomacy/application/contacts-source.port";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  GetSovereigntyRelationsUseCase,
} from "../diplomacy/application/get-sovereignty-relations.usecase";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../diplomacy/application/sovereignty-source.port";
import {
  ESI_DIPLOMACY_CLIENT_TOKEN,
  EsiDiplomacyClient,
} from "../diplomacy/infrastructure/esi-diplomacy.client";
import {
  DIPLOMACY_CONTROLLER_TOKEN,
  DiplomacyController,
} from "../diplomacy/presentation/diplomacy.controller";
import {
  HEALTH_CONTROLLER_TOKEN,
  HealthController,
} from "../health/presentation/health.controller";
import {
  ESI_TOKEN_USECASE_TOKEN,
  EsiTokenUseCase,
} from "../identity/application/esi-token.usecase";
import { EVE_SSO_TOKEN, type EveSso } from "../identity/application/eve-sso.port";
import { LOGIN_USECASE_TOKEN, LoginUseCase } from "../identity/application/login.usecase";
import { SESSION_REPOSITORY_TOKEN } from "../identity/application/session-repository.port";
import { SESSION_SECRETS_TOKEN } from "../identity/application/session-secrets.port";
import { SESSION_USECASE_TOKEN, SessionUseCase } from "../identity/application/session.usecase";
import { SETTINGS_USECASE_TOKEN, SettingsUseCase } from "../identity/application/settings.usecase";
import { NodeSessionSecrets } from "../identity/infrastructure/session-secrets.client";
import {
  AUTH_CONTROLLER_TOKEN,
  AUTH_WEB_URL_TOKEN,
  AuthController,
} from "../identity/presentation/auth.controller";
import {
  SETTINGS_CONTROLLER_TOKEN,
  SettingsController,
} from "../identity/presentation/settings.controller";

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
  container.register(KILLMAIL_SOURCE_TOKEN, { useClass: ZkillboardClient });
  container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
    useClass: GetSystemActivityUseCase,
  });
  container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

  // Health
  container.register(HEALTH_CONTROLLER_TOKEN, { useClass: HealthController });
}
