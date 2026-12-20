import type { AuthRosterResponse } from "@yomawari/shared/auth";
import type { SessionId, SessionMetadata } from "@yomawari/shared/domain/identity/session.entity";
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
  start(secret: string | null): Promise<StartAddCharacterResult>;
  finish(
    secret: string | null,
    input: { readonly code?: string; readonly state?: string },
  ): Promise<FinishAddCharacterResult>;
  roster(secret: string | null): Promise<AuthRosterResponse | null>;
}
