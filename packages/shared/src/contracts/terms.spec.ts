import { describe, expect, it } from "vitest";
import { TERMS_VERSION as DOMAIN_VERSION } from "../domain/identity/terms-acceptance.entity";
import {
  SAVED_DATA_PATH,
  savedDataPath,
  TERMS_ACCEPTANCE_PATH,
  TERMS_VERSION,
  termsAcceptancePath,
} from "./terms";

describe("terms contract", () => {
  it("fills the character into the paths and has one version", () => {
    expect(termsAcceptancePath(42)).toBe(TERMS_ACCEPTANCE_PATH.replace(":characterId", "42"));
    expect(savedDataPath(42)).toBe(SAVED_DATA_PATH.replace(":characterId", "42"));
    expect(TERMS_VERSION).toBe(DOMAIN_VERSION);
  });
});
