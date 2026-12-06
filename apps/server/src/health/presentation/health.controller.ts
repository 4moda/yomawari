import type { HealthResponse } from "@yomawari/shared/health";

/** Reports that the server is up. Knows nothing about HTTP. */
export class HealthController {
  check(): HealthResponse {
    return { status: "ok" };
  }
}
