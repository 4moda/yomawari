import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import { OWNED_DATA_LIFETIME_TOKEN } from "../application/identity/owned-data-lifetime.port";
import { CHARACTER_OWNER_REPOSITORY_TOKEN } from "../application/identity/character-owner-repository.port";
import { DynamoCharacterOwnerRepository } from "../infrastructure/identity/dynamo-character-owner.repository";
import { DynamoOwnedDataLifetime } from "../infrastructure/identity/dynamo-owned-data-lifetime.repository";
import { REFRESH_TOKEN_PROTECTOR_TOKEN } from "../application/identity/refresh-token-protector.port";
import { LINKED_SESSION_REPOSITORY_TOKEN } from "../application/identity/linked-session-repository.port";
import { DynamoLinkedSessionRepository } from "../infrastructure/identity/session/dynamo-linked-session.repository";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { TERMS_ACCEPTANCE_REPOSITORY_TOKEN } from "../application/identity/terms-acceptance-repository.port";
import {
  termsKey,
  DynamoTermsAcceptanceRepository,
} from "../infrastructure/identity/terms/dynamo-terms-acceptance.repository";
import type { Container } from "../di/container";
import {
  bridgeKey,
  DynamoJumpBridgeSetRepository,
  type JumpBridgeSetDynamoClient,
} from "../infrastructure/cartography/jump-bridge/dynamo-jump-bridge-set.repository";
import {
  createKmsRefreshTokenProtector,
  type RefreshTokenKmsClient,
} from "../infrastructure/identity/kms-refresh-token-protector.client";
import {
  DynamoSessionRepository,
  type SessionDynamoClient,
} from "../infrastructure/identity/session/dynamo-session.repository";
import {
  settingsKey,
  DynamoSettingsRepository,
  type SettingsDynamoClient,
} from "../infrastructure/identity/settings/dynamo-settings.repository";

export interface AwsStorageConfig {
  readonly phase: "dev" | "prd";
  /** Resolved by the caller from the Phase's infrastructure outputs, not discovered here. */
  readonly tableName: string;
  readonly sessionKeyArn: string;
  readonly dynamo: SessionDynamoClient & SettingsDynamoClient & JumpBridgeSetDynamoClient;
  readonly kms: RefreshTokenKmsClient;
}

/** Creates the AWS-only storage registration for the Lambda bootstrap; never makes SDK calls. */
export function createAwsStorageRegistration(
  config: AwsStorageConfig,
): (phase: AwsStorageConfig["phase"], container: Container) => void {
  const { phase, tableName, sessionKeyArn, dynamo, kms } = config;
  const protector = createKmsRefreshTokenProtector({ phase, keyArn: sessionKeyArn, client: kms });
  const dynamoConfig = { phase, tableName, client: dynamo };
  const sessions = new DynamoSessionRepository({ ...dynamoConfig, protector });
  const linkedSessions = new DynamoLinkedSessionRepository(dynamoConfig);
  const settings = new DynamoSettingsRepository(dynamoConfig);
  const terms = new DynamoTermsAcceptanceRepository(dynamoConfig);
  const jumpBridges = new DynamoJumpBridgeSetRepository(dynamoConfig);
  const characterOwners = new DynamoCharacterOwnerRepository(dynamoConfig);
  const lifetime = new DynamoOwnedDataLifetime({
    ...dynamoConfig,
    // A new store of a character's own data must be added here, or it expires while in use.
    keys: [settingsKey, bridgeKey, termsKey],
  });
  return (requestedPhase, container) => {
    if (requestedPhase !== phase)
      throw new Error("API Phase does not match the AWS storage Phase.");
    container.register(REFRESH_TOKEN_PROTECTOR_TOKEN, { useValue: protector });
    container.register(SESSION_REPOSITORY_TOKEN, { useValue: sessions });
    container.register(LINKED_SESSION_REPOSITORY_TOKEN, { useValue: linkedSessions });
    container.register(SETTINGS_REPOSITORY_TOKEN, { useValue: settings });
    container.register(TERMS_ACCEPTANCE_REPOSITORY_TOKEN, { useValue: terms });
    container.register(OWNED_DATA_LIFETIME_TOKEN, { useValue: lifetime });
    container.register(CHARACTER_OWNER_REPOSITORY_TOKEN, { useValue: characterOwners });
    container.register(JUMP_BRIDGE_SET_REPOSITORY_TOKEN, { useValue: jumpBridges });
  };
}
