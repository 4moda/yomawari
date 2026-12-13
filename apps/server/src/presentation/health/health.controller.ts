import type { HealthResponse } from "@yomawari/shared/health";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";

/** Reports that the server is up. Knows nothing about HTTP. */
@injectable()
export class HealthController {
  check(): HealthResponse {
    return { status: "ok" };
  }
}

export const HEALTH_CONTROLLER_TOKEN = createToken<HealthController>("health.HealthController");
