import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import {
  SYSTEM_SEARCH_MAX_RESULTS,
  SYSTEM_SEARCH_MIN_LENGTH,
  type SystemSearchResponse,
} from "@yomawari/shared/map";
import type { SearchSystemsUseCase } from "../application/search-systems.usecase";

/** Answers system queries. Checks the raw query values; knows nothing about HTTP. */
export class SystemController {
  constructor(private readonly searchSystems: SearchSystemsUseCase) {}

  /** Query: `q`, at least SYSTEM_SEARCH_MIN_LENGTH characters after trimming. */
  search(query: Readonly<Record<string, string>>): SystemSearchResponse | ApiErrorResponse {
    const { q = "" } = query;
    const text = q.trim().replace(/\s+/g, " ");
    if (text.length < SYSTEM_SEARCH_MIN_LENGTH) {
      return apiError(
        "badRequest",
        `q must have at least ${String(SYSTEM_SEARCH_MIN_LENGTH)} characters besides spaces`,
      );
    }
    const systems = this.searchSystems.execute({ text, limit: SYSTEM_SEARCH_MAX_RESULTS });
    return {
      systems: systems.map(({ id, name, securityStatus, securityBand }) => ({
        id,
        name,
        securityStatus,
        securityBand,
      })),
    };
  }
}
