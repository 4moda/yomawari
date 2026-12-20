import type { AuthRosterResponse } from "@yomawari/shared/auth";
import type {
  Session,
  SessionId,
  SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";
import type {
  FinishAddCharacterResult,
  StartAddCharacterResult,
} from "../../application/identity/add-character.usecase";

export const ADD_CHARACTER_STATE_PREFIX = "add.";

export interface LocalAccountRoster {
  redirectAfterAdd(success: boolean): string;
  hasBinding(session: SessionMetadata): Promise<boolean>;
  bindVerifiedSession(session: SessionMetadata, ownerHash: string | undefined): Promise<void>;
  revoke(id: SessionId): Promise<void>;
  /** Opt-in normal local: save a login for a previously enrolled character, without a legacy copy. */
  saveBoundSession?(
    session: Session,
    ownerHash: string | undefined,
    previousId: SessionId | null,
  ): Promise<boolean>;
  start(secret: string | null, purpose: "add" | "setup"): Promise<StartAddCharacterResult>;
  finish(
    secret: string | null,
    input: { readonly code?: string; readonly state?: string },
  ): Promise<
    | FinishAddCharacterResult
    | { readonly session: { readonly secret: string; readonly maxAgeSeconds: number } }
  >;
  roster(secret: string | null): Promise<AuthRosterResponse | null>;
}
