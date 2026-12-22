import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  SYSTEM_SEARCH_NAME_PARAM,
  SYSTEM_SEARCH_PATH,
  type SystemSearchResponse,
} from "@yomawari/shared/map";
import type { ApiResult } from "../application/api-result.port";
import type { MapApi } from "../application/map-api.port";

/**
 * The map API over HTTP, on the same origin (the Vite dev server proxies /api to the server).
 * The bodies come from our own server and share its types in packages/shared, so a success body
 * is trusted as is; an error body or a failed request becomes an error code.
 */
export class MapApiClient implements MapApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  searchSystems(text: string): Promise<ApiResult<SystemSearchResponse>> {
    const params = new URLSearchParams({ [SYSTEM_SEARCH_NAME_PARAM]: text });
    return this.get(`${SYSTEM_SEARCH_PATH}?${params.toString()}`);
  }

  private async get<T>(url: string): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(url);
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      if (!response.ok) return { kind: "error", code: "internal" };
      return { kind: "ok", value: body as T };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
