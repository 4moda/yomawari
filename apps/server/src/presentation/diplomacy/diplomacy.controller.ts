import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import {
  DIPLOMACY_SYSTEM_ID_PARAM,
  type SovereigntyHolderResponse,
  type SovereigntyRelationsResponse,
} from "@yomawari/shared/diplomacy";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  type GetSovereigntyRelationsUseCase,
  type SovereigntyViewerAuth,
} from "../../application/diplomacy/get-sovereignty-relations.usecase";
import {
  GET_SOVEREIGNTY_HOLDER_USECASE_TOKEN,
  type GetSovereigntyHolderUseCase,
} from "../../application/diplomacy/get-sovereignty-holder.usecase";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";

/**
 * Diplomacy endpoints. Knows nothing about HTTP or identity internals: routes resolve any ESI
 * access token and pass it here.
 */
@injectable()
export class DiplomacyController {
  constructor(
    @inject(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN)
    private readonly getSovereigntyRelations: GetSovereigntyRelationsUseCase,
    @inject(GET_SOVEREIGNTY_HOLDER_USECASE_TOKEN)
    private readonly getSovereigntyHolder: GetSovereigntyHolderUseCase,
  ) {}

  /** The holder of the system in the query's `systemId`. */
  async holder(
    query: Readonly<Record<string, string>>,
  ): Promise<SovereigntyHolderResponse | ApiErrorResponse> {
    const text = query[DIPLOMACY_SYSTEM_ID_PARAM] ?? "";
    const systemId = /^\d+$/.test(text) ? Number(text) : 0;
    if (!Number.isSafeInteger(systemId) || systemId <= 0) {
      return apiError("badRequest", `${DIPLOMACY_SYSTEM_ID_PARAM} must be a solar system id`);
    }
    try {
      return { holder: await this.getSovereigntyHolder.execute(toSystemId(systemId)) };
    } catch (error) {
      console.warn(`Could not load the sovereignty holder: ${messageOf(error)}`);
      return apiError("unavailable", "Sovereignty data is temporarily unavailable");
    }
  }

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
