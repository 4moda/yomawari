import type { Hono } from "hono";
import { ACTIVITY_CONTROLLER_TOKEN } from "./activity/presentation/activity.controller";
import type { StarMap } from "./cartography/infrastructure/star-map.loader";
import { JUMP_BRIDGE_CONTROLLER_TOKEN } from "./cartography/presentation/jump-bridge.controller";
import { MAP_CONTROLLER_TOKEN } from "./cartography/presentation/map.controller";
import { SYSTEM_CONTROLLER_TOKEN } from "./cartography/presentation/system.controller";
import { registerCore } from "./composition/core.registry";
import { Container } from "./di/container";
import {
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
} from "./diplomacy/application/contacts-source.port";
import { DIPLOMACY_CONTROLLER_TOKEN } from "./diplomacy/presentation/diplomacy.controller";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HEALTH_CONTROLLER_TOKEN } from "./health/presentation/health.controller";
import type { EveSso } from "./identity/application/eve-sso.port";
import { AUTH_CONTROLLER_TOKEN } from "./identity/presentation/auth.controller";
import { SETTINGS_CONTROLLER_TOKEN } from "./identity/presentation/settings.controller";
import { LOCAL_CONTROLLER_TOKEN } from "./local/presentation/local.controller";
import { ESI_SCOPE_READ_LOCATION } from "./location/application/location-source.port";
import { LOCATION_CONTROLLER_TOKEN } from "./location/presentation/location.controller";
import { THREAT_CONTROLLER_TOKEN } from "./threat/presentation/threat.controller";

/**
 * The ESI scopes a login asks for: those the features use, each declared next to its port.
 * A new one goes here and in the README: it must also be registered for the application at
 * developers.eveonline.com, or every login fails with invalid_scope.
 */
export const ESI_SCOPES: readonly string[] = [
  ESI_SCOPE_READ_LOCATION,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  ESI_SCOPE_ALLIANCE_CONTACTS,
];

/**
 * Storage configuration for `createContainer` / `createApp`: a storage registry hook
 * (such as `registerSqliteStorage`, `registerMemoryStorage`, or a future cloud registry).
 */
export interface AppStorage {
  readonly registerStorage: (container: Container) => void;
}

/** What the identity context needs: stores, EVE SSO (null when not configured), the web. */
export type AppAuth = AppStorage & {
  readonly sso: EveSso | null;
  /** The web's root URL: where a login ends, and the only origin unsafe methods may come from. */
  readonly webUrl: string;
  readonly secureCookies: boolean;
};

/** Wires the server's dependencies into a fresh DI container via the storage and core registries. */
export function createContainer(starMap: StarMap, auth: AppAuth): Container {
  const container = new Container();
  auth.registerStorage(container);
  registerCore(container, { starMap, sso: auth.sso, webUrl: auth.webUrl });
  return container;
}

/** Builds the HTTP app from an already-configured DI container. */
export function createAppFromContainer(
  container: Container,
  options: Pick<AppAuth, "webUrl" | "secureCookies">,
): Hono {
  const routes = createApiRoutes(
    {
      health: container.resolve(HEALTH_CONTROLLER_TOKEN),
      map: container.resolve(MAP_CONTROLLER_TOKEN),
      system: container.resolve(SYSTEM_CONTROLLER_TOKEN),
      jumpBridges: container.resolve(JUMP_BRIDGE_CONTROLLER_TOKEN),
      auth: container.resolve(AUTH_CONTROLLER_TOKEN),
      settings: container.resolve(SETTINGS_CONTROLLER_TOKEN),
      diplomacy: container.resolve(DIPLOMACY_CONTROLLER_TOKEN),
      activity: container.resolve(ACTIVITY_CONTROLLER_TOKEN),
      local: container.resolve(LOCAL_CONTROLLER_TOKEN),
      threat: container.resolve(THREAT_CONTROLLER_TOKEN),
      location: container.resolve(LOCATION_CONTROLLER_TOKEN),
    },
    { secureCookies: options.secureCookies },
  );
  return createHttpHandler(routes, { webOrigin: new URL(options.webUrl).origin });
}

/** Builds the HTTP app: resolves controllers from the DI container, wires routes and handler. */
export function createApp(starMap: StarMap, auth: AppAuth): Hono {
  return createAppFromContainer(createContainer(starMap, auth), auth);
}
