import type { Hono } from "hono";
import { GetNeighborhoodUseCase } from "./cartography/application/get-neighborhood.usecase";
import type { StarMap } from "./cartography/infrastructure/star-map.loader";
import { MapController } from "./cartography/presentation/map.controller";
import { createApiRoutes } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { HealthController } from "./health/presentation/health.controller";

/** Builds the HTTP app over a loaded star map: the use cases, controllers, routes and handler. */
export function createApp(starMap: StarMap): Hono {
  const routes = createApiRoutes({
    health: new HealthController(),
    map: new MapController(new GetNeighborhoodUseCase(starMap.graph, starMap.sdeVersion)),
  });
  return createHttpHandler(routes);
}
