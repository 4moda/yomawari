import type { OwnerId } from "../shared-kernel/owner-id.value";

/**
 * The version of the terms of use, defined only here. The text is in
 * packages/web/src/locales/en/terms.json: when its meaning changes, change this date in the same
 * pull request, and everyone is asked again.
 */
export const TERMS_VERSION = "2026-12-23";

/** That an owner accepted a version of the terms (the aggregate in docs/domain/contexts.md). */
export interface TermsAcceptance {
  readonly ownerId: OwnerId;
  readonly version: string;
  readonly acceptedAt: Date;
}

export class UnknownTermsVersionError extends Error {
  override readonly name = "UnknownTermsVersionError";
}

/** Only the current version can be accepted. */
export function acceptTerms(ownerId: OwnerId, version: string, acceptedAt: Date): TermsAcceptance {
  if (version !== TERMS_VERSION) {
    throw new UnknownTermsVersionError("Only the current terms can be accepted");
  }
  return Object.freeze({ ownerId, version, acceptedAt });
}
