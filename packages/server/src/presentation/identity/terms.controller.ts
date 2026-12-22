import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { TermsAcceptanceResponse } from "@yomawari/shared/terms";
import { UnknownTermsVersionError } from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import {
  toCharacterId,
  type CharacterId,
} from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import { TERMS_USECASE_TOKEN, type TermsUseCase } from "../../application/identity/terms.usecase";

/** Which terms of use the logged-in character accepted; the routes check who is logged in. */
@injectable()
export class TermsController {
  constructor(@inject(TERMS_USECASE_TOKEN) private readonly terms: TermsUseCase) {}

  acceptedVersion(characterId: number): Promise<string | null> {
    return this.terms.acceptedVersion(toCharacterId(characterId));
  }

  async accept(
    characterId: CharacterId,
    body: unknown,
  ): Promise<TermsAcceptanceResponse | ApiErrorResponse> {
    const version =
      typeof body === "object" && body !== null && "version" in body ? body.version : undefined;
    if (typeof version !== "string") return apiError("badRequest", "version must be a string");
    try {
      const { acceptedAt } = await this.terms.accept(characterId, version);
      return { version, acceptedAt: acceptedAt.toISOString() };
    } catch (error) {
      if (error instanceof UnknownTermsVersionError) return apiError("badRequest", error.message);
      throw error;
    }
  }
}

export const TERMS_CONTROLLER_TOKEN = createToken<TermsController>("identity.TermsController");
