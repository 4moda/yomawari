export { TERMS_VERSION } from "../domain/identity/terms-acceptance.entity";

/** PUT: the logged-in character accepts the terms. Errors: ApiErrorResponse (api-error.ts). */
export const TERMS_ACCEPTANCE_PATH = "/api/v1/characters/:characterId/terms-acceptance";
/** DELETE: removes what the server keeps for the logged-in character, and logs out. */
export const SAVED_DATA_PATH = "/api/v1/characters/:characterId/saved-data";

export function termsAcceptancePath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/terms-acceptance`;
}

export function savedDataPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/saved-data`;
}

export interface TermsAcceptanceRequest {
  readonly version: string;
}

export interface TermsAcceptanceResponse {
  readonly version: string;
  /** UTC ISO 8601. */
  readonly acceptedAt: string;
}
