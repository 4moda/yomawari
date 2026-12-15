import type { HealthResponse } from "@yomawari/shared/health";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";

export const APP_VERSION_TOKEN = createToken<string>("health.AppVersion");

/** Reports that the server is up. Knows nothing about HTTP. */
@injectable()
export class HealthController {
  constructor(@inject(APP_VERSION_TOKEN) private readonly version: string = "dev") {}

  check(): HealthResponse {
    return { status: "ok", version: this.version };
  }
}

export const HEALTH_CONTROLLER_TOKEN = createToken<HealthController>("health.HealthController");
