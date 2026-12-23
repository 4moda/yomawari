import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  acceptTerms,
  type TermsAcceptance,
} from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  TERMS_ACCEPTANCE_REPOSITORY_TOKEN,
  type TermsAcceptanceRepository,
} from "./terms-acceptance-repository.port";

/** Reading and recording which terms of use a character accepted. */
@injectable()
export class TermsUseCase {
  constructor(
    @inject(TERMS_ACCEPTANCE_REPOSITORY_TOKEN)
    private readonly repository: TermsAcceptanceRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async acceptedVersion(characterId: CharacterId): Promise<string | null> {
    return (await this.repository.get(ownerIdForCharacter(characterId)))?.version ?? null;
  }

  /** Throws an UnknownTermsVersionError for any version but the current one. */
  async accept(characterId: CharacterId, version: string): Promise<TermsAcceptance> {
    const acceptance = acceptTerms(ownerIdForCharacter(characterId), version, this.now());
    await this.repository.put(acceptance);
    return acceptance;
  }
}

export const TERMS_USECASE_TOKEN = createToken<TermsUseCase>("identity.TermsUseCase");
