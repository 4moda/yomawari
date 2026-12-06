import { isApiErrorResponse, type ApiErrorCode } from "@yomawari/shared/api-error";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { NEIGHBORHOOD_PATH, SYSTEM_SEARCH_PATH } from "@yomawari/shared/map";
import type { MapController } from "../cartography/presentation/map.controller";
import type { SystemController } from "../cartography/presentation/system.controller";
import type { HealthController } from "../health/presentation/health.controller";

/** What a route reads from a request. Only the query for now; a body comes with the first POST. */
export interface ApiRequest {
  /** One value per name; a repeated name keeps its first value. */
  readonly query: Readonly<Record<string, string>>;
}

export type ApiStatus = 200 | 400 | 404 | 500;

/** What the handler sends back: the status and the body, as JSON. */
export interface ApiReply {
  readonly status: ApiStatus;
  readonly body: unknown;
}

/** One API endpoint: which request it answers and which controller call answers it. */
export interface ApiRoute {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly handle: (request: ApiRequest) => Promise<ApiReply>;
}

/** The controllers, by the calls the routes make (so a spec can pass a stub). */
export interface ApiControllers {
  readonly health: HealthController;
  readonly map: Pick<MapController, "neighborhood">;
  readonly system: Pick<SystemController, "search">;
}

const STATUS_OF_ERROR: Readonly<Record<ApiErrorCode, ApiStatus>> = {
  badRequest: 400,
  notFound: 404,
  internal: 500,
};

/**
 * 200 for a result; the error's status for an ApiErrorResponse. Takes a controller's result or
 * its promise. A success body must never have a top-level `error` key.
 */
async function reply(result: unknown): Promise<ApiReply> {
  const body: unknown = await result;
  return { status: isApiErrorResponse(body) ? STATUS_OF_ERROR[body.error.code] : 200, body };
}

/** The routing table. No Hono here, so any handler (HTTP, serverless) can reuse it. */
export function createApiRoutes(controllers: ApiControllers): readonly ApiRoute[] {
  return [
    { method: "GET", path: HEALTH_PATH, handle: () => reply(controllers.health.check()) },
    {
      method: "GET",
      path: NEIGHBORHOOD_PATH,
      handle: ({ query }) => reply(controllers.map.neighborhood(query)),
    },
    {
      method: "GET",
      path: SYSTEM_SEARCH_PATH,
      handle: ({ query }) => reply(controllers.system.search(query)),
    },
  ];
}
