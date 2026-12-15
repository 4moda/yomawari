import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";

/** What a request shows to prove who sends. An agent's token or API key is added here. */
export interface IngestCredentials {
  /** The secret in the browser's session cookie. */
  readonly sessionSecret: string | null;
}

export interface IngestSender {
  /** Whose settings apply and who may read the reports. */
  readonly characterId: CharacterId;
}

/** Tells who sends log lines (ADR 0015); null when the credentials are not accepted. */
export interface IngestAuthenticator {
  authenticate(credentials: IngestCredentials): Promise<IngestSender | null>;
}

export const INGEST_AUTHENTICATOR_TOKEN = createToken<IngestAuthenticator>(
  "ingestion.IngestAuthenticator",
);
