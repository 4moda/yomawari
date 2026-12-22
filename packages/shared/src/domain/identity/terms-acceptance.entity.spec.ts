import { describe, expect, it } from "vitest";
import { toOwnerId } from "../shared-kernel/owner-id.value";
import { acceptTerms, TERMS_VERSION, UnknownTermsVersionError } from "./terms-acceptance.entity";

const owner = toOwnerId("character:90000001");
const now = new Date("2026-12-23T12:00:00Z");

describe("acceptTerms", () => {
  it("has a date as the version", () => {
    expect(new Date(TERMS_VERSION).toISOString().slice(0, 10)).toBe(TERMS_VERSION);
  });

  it("accepts the current version only", () => {
    expect(acceptTerms(owner, TERMS_VERSION, now)).toEqual({
      ownerId: owner,
      version: TERMS_VERSION,
      acceptedAt: now,
    });
    for (const version of ["2000-01-01", "", "toString"]) {
      expect(() => acceptTerms(owner, version, now)).toThrow(UnknownTermsVersionError);
    }
  });
});
