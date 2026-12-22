import { describe, expect, it } from "vitest";
import {
  TERMS_VERSION,
  UnknownTermsVersionError,
  type TermsAcceptance,
} from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { TermsUseCase } from "./terms.usecase";

const pilot = toCharacterId(90000001);
const other = toCharacterId(90000002);
const now = new Date("2026-12-23T12:00:00Z");

function setup() {
  const saved = new Map<OwnerId, TermsAcceptance>();
  const use = new TermsUseCase(
    {
      get: (id) => Promise.resolve(saved.get(id) ?? null),
      put: (acceptance) => Promise.resolve(void saved.set(acceptance.ownerId, acceptance)),
      delete: (id) => Promise.resolve(void saved.delete(id)),
    },
    () => now,
  );
  return { saved, use };
}

describe("TermsUseCase", () => {
  it("records the version and the time per character", async () => {
    const { saved, use } = setup();
    expect(await use.acceptedVersion(pilot)).toBeNull();

    await use.accept(pilot, TERMS_VERSION);

    expect(await use.acceptedVersion(pilot)).toBe(TERMS_VERSION);
    expect(await use.acceptedVersion(other)).toBeNull();
    expect([...saved.values()]).toEqual([
      { ownerId: "character:90000001", version: TERMS_VERSION, acceptedAt: now },
    ]);
  });

  it("does not record an unknown version", async () => {
    const { saved, use } = setup();
    await expect(use.accept(pilot, "2000-01-01")).rejects.toThrow(UnknownTermsVersionError);
    expect(saved.size).toBe(0);
  });
});
