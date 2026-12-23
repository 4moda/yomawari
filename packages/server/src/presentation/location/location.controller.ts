import { log } from "../../observability/diagnostic-logger";
import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { PlayerLocationResponse } from "@yomawari/shared/location";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_PLAYER_LOCATION_USECASE_TOKEN,
  type GetPlayerLocationUseCase,
  type LocationViewerAuth,
} from "../../application/location/get-player-location.usecase";

/**
 * Location endpoint for a logged-in character. Knows nothing about HTTP or identity internals:
 * routes check the login, resolve the ESI access token and pass it here.
 */
@injectable()
export class LocationController {
  constructor(
    @inject(GET_PLAYER_LOCATION_USECASE_TOKEN)
    private readonly getPlayerLocation: GetPlayerLocationUseCase,
  ) {}

  /** `refreshFailed`: there should be a token, but EVE SSO did not give one this time. */
  async current({
    token,
    refreshFailed = false,
  }: {
    readonly token: LocationViewerAuth | null;
    readonly refreshFailed?: boolean;
  }): Promise<PlayerLocationResponse | ApiErrorResponse> {
    if (refreshFailed) return unavailable();
    try {
      const result = await this.getPlayerLocation.execute(token);
      if (result.status === "scopeMissing") {
        return apiError("forbidden", "Location scope is missing", { reason: "scopeMissing" });
      }
      return { systemId: result.systemId };
    } catch (error) {
      // Upstream messages can include a character ID or other private values.
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      const reason =
        typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600
          ? "http"
          : error instanceof Error && error.name === "TimeoutError"
            ? "timeout"
            : "unknown";
      log.warn({
        event: "location_failed",
        reason,
        ...(reason === "http" && typeof status === "number" ? { status } : {}),
      });
      return unavailable();
    }
  }
}

function unavailable(): ApiErrorResponse {
  return apiError("unavailable", "Location is temporarily unavailable");
}

export const LOCATION_CONTROLLER_TOKEN = createToken<LocationController>(
  "location.LocationController",
);
