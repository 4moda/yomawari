import type { Hono } from "hono";
import { ACTIVITY_CONTROLLER_TOKEN } from "./presentation/activity/activity.controller";
import type { StarMap } from "./infrastructure/cartography/star-map.loader";
import { JUMP_BRIDGE_CONTROLLER_TOKEN } from "./presentation/cartography/jump-bridge.controller";
import { MAP_CONTROLLER_TOKEN } from "./presentation/cartography/map.controller";
import { SYSTEM_CONTROLLER_TOKEN } from "./presentation/cartography/system.controller";
import { registerCore } from "./composition/core.registry";
import { Container } from "./di/container";
import {
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
} from "./application/diplomacy/contacts-source.port";
import { DIPLOMACY_CONTROLLER_TOKEN } from "./presentation/diplomacy/diplomacy.controller";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HEALTH_CONTROLLER_TOKEN } from "./presentation/health/health.controller";
import type { ShipNames } from "./infrastructure/intel/ship-name.loader";
import { INGEST_CONTROLLER_TOKEN } from "./presentation/ingestion/ingest.controller";
import { INTEL_CONTROLLER_TOKEN } from "./presentation/intel/intel.controller";
import type { EveSso } from "./application/identity/eve-sso.port";
import { AUTH_CONTROLLER_TOKEN } from "./presentation/identity/auth.controller";
import { SETTINGS_CONTROLLER_TOKEN } from "./presentation/identity/settings.controller";
import { LOCAL_CONTROLLER_TOKEN } from "./presentation/local/local.controller";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import { LOCATION_CONTROLLER_TOKEN } from "./presentation/location/location.controller";
import { THREAT_CONTROLLER_TOKEN } from "./presentation/threat/threat.controller";

/**
 * Asked for before their features exist (the user's choice), so that one login is enough:
 * waypoints and in-game windows (#76, the only ones that are not read-only), online state (#76)
 * and Ansiblex structures (#48). Each moves next to its feature's port when that is built.
 */
const ESI_SCOPES_AHEAD: readonly string[] = [
  "esi-ui.write_waypoint.v1",
  "esi-ui.open_window.v1",
  "esi-location.read_online.v1",
  "esi-search.search_structures.v1",
  "esi-universe.read_structures.v1",
];

/**
 * The ESI scopes a login asks for: those the features use, each declared next to its port,
 * and those asked for ahead. A new one goes here and in the README: it must also be registered for the application at
 * developers.eveonline.com, or every login fails with invalid_scope.
 */
export const ESI_SCOPES: readonly string[] = [
  ESI_SCOPE_READ_LOCATION,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ...ESI_SCOPES_AHEAD,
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

/**
 * Wires the server's dependencies into a fresh DI container via the storage and core registries.
 * `ships` are the names intel is read with (data/ships.json); without them no ship is recognised.
 */
export function createContainer(
  starMap: StarMap,
  auth: AppAuth,
  ships: readonly ShipNames[] = [],
): Container {
  const container = new Container();
  auth.registerStorage(container);
  registerCore(container, { starMap, ships, sso: auth.sso, webUrl: auth.webUrl });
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
      ingest: container.resolve(INGEST_CONTROLLER_TOKEN),
      intel: container.resolve(INTEL_CONTROLLER_TOKEN),
    },
    { secureCookies: options.secureCookies },
  );
  return createHttpHandler(routes, { webOrigin: new URL(options.webUrl).origin });
}

/** Builds the HTTP app: resolves controllers from the DI container, wires routes and handler. */
export function createApp(starMap: StarMap, auth: AppAuth): Hono {
  return createAppFromContainer(createContainer(starMap, auth), auth);
}
