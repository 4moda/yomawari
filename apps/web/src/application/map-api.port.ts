import type { ApiErrorCode } from "@yomawari/shared/api-error";
import type { NeighborhoodResponse, SystemSearchResponse } from "@yomawari/shared/map";

/** A server answer: the body, or the error code (a failed request counts as `internal`). */
export type ApiResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "error"; readonly code: ApiErrorCode };

/** The map API as the screens need it. Implemented in infrastructure, given by a provider. */
export interface MapApi {
  searchSystems(text: string): Promise<ApiResult<SystemSearchResponse>>;
  neighborhood(systemId: number, jumps: number): Promise<ApiResult<NeighborhoodResponse>>;
}
