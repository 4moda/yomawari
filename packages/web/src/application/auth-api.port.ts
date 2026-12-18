import type {
  AuthAddCharacterStartResponse,
  AuthMeResponse,
  AuthRosterResponse,
} from "@yomawari/shared/auth";
import type { ApiResult } from "./map-api.port";

/** The login API as the header needs it (ADR 0010). Implemented in infrastructure. */
export interface AuthApi {
  /** Who is logged in, and whether the login can be used at all. */
  me(): Promise<ApiResult<AuthMeResponse>>;
  /** Ends the session. The login itself is a plain link to the server, not a call. */
  logout(): Promise<ApiResult<void>>;
  roster?(): Promise<ApiResult<AuthRosterResponse>>;
  startAddCharacter?(): Promise<ApiResult<AuthAddCharacterStartResponse>>;
}
