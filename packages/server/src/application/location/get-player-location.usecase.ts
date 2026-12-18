import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  ESI_SCOPE_READ_LOCATION,
  LOCATION_SOURCE_TOKEN,
  type LocationSource,
} from "./location-source.port";

/** The ESI credentials of a logged-in character. */
export interface LocationViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

export type PlayerLocation =
  { readonly status: "located"; readonly systemId: SystemId } | { readonly status: "scopeMissing" };

/**
 * Where a logged-in character is now. `auth` is null when the session has no refresh token, which
 * like a missing scope means ESI cannot be asked until the user logs in again. Rejects when the
 * source fails.
 */
@injectable()
export class GetPlayerLocationUseCase {
  constructor(@inject(LOCATION_SOURCE_TOKEN) private readonly source: LocationSource) {}

  async execute(auth: LocationViewerAuth | null): Promise<PlayerLocation> {
    if (auth === null || !auth.scopes.includes(ESI_SCOPE_READ_LOCATION)) {
      return { status: "scopeMissing" };
    }
    const systemId = await this.source.fetchSystemId(auth.characterId, auth.accessToken);
    return { status: "located", systemId };
  }
}

export const GET_PLAYER_LOCATION_USECASE_TOKEN = createToken<GetPlayerLocationUseCase>(
  "location.GetPlayerLocationUseCase",
);
