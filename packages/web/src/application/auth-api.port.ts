import type { AuthMeResponse } from "@yomawari/shared/auth";
import type { ApiResult } from "./api-result.port";

/** The login API as the header needs it (ADR 0010). Implemented in infrastructure. */
export interface AuthApi {
  /** Who is logged in, and whether the login can be used at all. */
  me(signal?: AbortSignal): Promise<ApiResult<AuthMeResponse>>;
  /** Ends the session. The login itself is a plain link to the server, not a call. */
  logout(): Promise<ApiResult<void>>;
  /** Takes an added character out of this browser; its saved data stays. */
  removeCharacter?(characterId: number): Promise<ApiResult<void>>;
  /** Records that the character accepted this version of the terms. */
  acceptTerms?(characterId: number, version: string): Promise<ApiResult<void>>;
  /** Deletes what the server keeps for the character, and ends its sessions. */
  deleteSavedData?(characterId: number): Promise<ApiResult<void>>;
}
