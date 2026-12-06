import { HEALTH_PATH } from "@yomawari/shared/health";
import type { HealthController } from "../health/presentation/health.controller";

/** One API endpoint: which request it answers and which controller call answers it. */
export interface ApiRoute {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly handle: () => unknown;
}

export interface ApiControllers {
  readonly health: HealthController;
}

/** The routing table. No Hono here, so any handler (HTTP, serverless) can reuse it. */
export function createApiRoutes(controllers: ApiControllers): readonly ApiRoute[] {
  return [{ method: "GET", path: HEALTH_PATH, handle: () => controllers.health.check() }];
}
