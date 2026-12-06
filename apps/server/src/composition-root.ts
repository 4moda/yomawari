import type { Hono } from "hono";
import { GetNeighborhoodUseCase } from "./cartography/application/get-neighborhood.usecase";
import type { StarMap } from "./cartography/infrastructure/star-map.loader";
import { SearchSystemsUseCase } from "./cartography/application/search-systems.usecase";
import { MapController } from "./cartography/presentation/map.controller";
import { SystemController } from "./cartography/presentation/system.controller";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HealthController } from "./health/presentation/health.controller";

/** Builds the HTTP app over a loaded star map: the use cases, controllers, routes and handler. */
export function createApp(starMap: StarMap): Hono {
  const routes = createApiRoutes({
    health: new HealthController(),
    map: new MapController(new GetNeighborhoodUseCase(starMap.graph, starMap.sdeVersion)),
    system: new SystemController(new SearchSystemsUseCase(starMap.graph)),
  });
  return createHttpHandler(routes);
}
