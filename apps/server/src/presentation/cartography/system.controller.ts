import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import {
  SYSTEM_SEARCH_MAX_RESULTS,
  SYSTEM_SEARCH_MIN_LENGTH,
  SYSTEM_SEARCH_NAME_PARAM,
  type SystemSearchResponse,
} from "@yomawari/shared/map";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  SEARCH_SYSTEMS_USECASE_TOKEN,
  type SearchSystemsUseCase,
} from "../../application/cartography/search-systems.usecase";

/** Answers system queries. Checks the raw query values; knows nothing about HTTP. */
@injectable()
export class SystemController {
  constructor(
    @inject(SEARCH_SYSTEMS_USECASE_TOKEN) private readonly searchSystems: SearchSystemsUseCase,
  ) {}

  /** Query: `name`, at least SYSTEM_SEARCH_MIN_LENGTH characters after trimming. */
  search(query: Readonly<Record<string, string>>): SystemSearchResponse | ApiErrorResponse {
    const raw = query[SYSTEM_SEARCH_NAME_PARAM] ?? "";
    const text = raw.trim().replace(/\s+/g, " ");
    if (text.length < SYSTEM_SEARCH_MIN_LENGTH) {
      return apiError(
        "badRequest",
        `${SYSTEM_SEARCH_NAME_PARAM} must have at least ${String(SYSTEM_SEARCH_MIN_LENGTH)} characters besides spaces`,
      );
    }
    const systems = this.searchSystems.execute({ text, limit: SYSTEM_SEARCH_MAX_RESULTS });
    return {
      systemMatches: systems.map(({ id, name, securityStatus, securityBand }) => ({
        id,
        name,
        securityStatus,
        securityBand,
      })),
    };
  }
}

export const SYSTEM_CONTROLLER_TOKEN = createToken<SystemController>(
  "cartography.SystemController",
);
