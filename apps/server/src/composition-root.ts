import type { Hono } from "hono";
import { GetNeighborhoodUseCase } from "./cartography/application/get-neighborhood.usecase";
import type { StarMap } from "./cartography/infrastructure/star-map.loader";
import { SearchSystemsUseCase } from "./cartography/application/search-systems.usecase";
import { MapController } from "./cartography/presentation/map.controller";
import { SystemController } from "./cartography/presentation/system.controller";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HealthController } from "./health/presentation/health.controller";
import type { EveSso } from "./identity/application/eve-sso.port";
import { LoginUseCase } from "./identity/application/login.usecase";
import type { SessionRepository } from "./identity/application/session-repository.port";
import { SessionUseCase } from "./identity/application/session.usecase";
import { NodeSessionSecrets } from "./identity/infrastructure/session-secrets.client";
import { AuthController } from "./identity/presentation/auth.controller";

/** What the login needs: the session store, EVE SSO (null when not configured), the web. */
export interface AppAuth {
  readonly sessions: SessionRepository;
  readonly sso: EveSso | null;
  /** The web's root URL: where a login ends, and the only origin a POST may come from. */
  readonly webUrl: string;
  readonly secureCookies: boolean;
}

/** Builds the HTTP app: the use cases, controllers, routes and handler. */
export function createApp(starMap: StarMap, auth: AppAuth): Hono {
  const secrets = new NodeSessionSecrets();
  const login = auth.sso === null ? null : new LoginUseCase(auth.sso, auth.sessions, secrets);
  const routes = createApiRoutes(
    {
      health: new HealthController(),
      map: new MapController(new GetNeighborhoodUseCase(starMap.graph, starMap.sdeVersion)),
      system: new SystemController(new SearchSystemsUseCase(starMap.graph)),
      auth: new AuthController(
        login,
        new SessionUseCase(auth.sessions, secrets, auth.sso),
        auth.webUrl,
      ),
    },
    { secureCookies: auth.secureCookies },
  );
  return createHttpHandler(routes, { webOrigin: new URL(auth.webUrl).origin });
}
