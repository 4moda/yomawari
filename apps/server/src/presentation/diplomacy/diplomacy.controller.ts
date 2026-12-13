import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { SovereigntyRelationsResponse } from "@yomawari/shared/diplomacy";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  type GetSovereigntyRelationsUseCase,
  type SovereigntyViewerAuth,
} from "../../application/diplomacy/get-sovereignty-relations.usecase";

/**
 * Diplomacy endpoints. Knows nothing about HTTP or identity internals: routes resolve any ESI
 * access token and pass it here.
 */
@injectable()
export class DiplomacyController {
  constructor(
    @inject(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN)
    private readonly getSovereigntyRelations: GetSovereigntyRelationsUseCase,
  ) {}

  async sovereignty(
    auth: SovereigntyViewerAuth | null,
  ): Promise<SovereigntyRelationsResponse | ApiErrorResponse> {
    try {
      const result = await this.getSovereigntyRelations.execute(auth);
      return {
        systems: result.systems.map(({ systemId, relation }) => ({ systemId, relation })),
        personalized: result.personalized,
      };
    } catch (error) {
      // Never log auth or tokens; only the upstream failure message goes to the log.
      console.warn(`Could not load sovereignty map: ${messageOf(error)}`);
      return apiError("unavailable", "Sovereignty data is temporarily unavailable");
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const DIPLOMACY_CONTROLLER_TOKEN = createToken<DiplomacyController>(
  "diplomacy.DiplomacyController",
);
