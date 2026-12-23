import { describe, expect, it } from "vitest";
import { TERMS_VERSION } from "@yomawari/shared/terms";
import type { TermsAcceptance } from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { TermsAcceptanceRepository } from "../../application/identity/terms-acceptance-repository.port";
import { TermsUseCase } from "../../application/identity/terms.usecase";
import { TermsController } from "./terms.controller";

const pilot = toCharacterId(90000001);
const now = new Date("2026-12-23T12:00:00Z");

function setup() {
  let saved: TermsAcceptance | null = null;
  const repository: TermsAcceptanceRepository = {
    get: () => Promise.resolve(saved),
    put: (acceptance) => Promise.resolve(void (saved = acceptance)),
    delete: () => Promise.reject(new Error("not used")),
  };
  return new TermsController(new TermsUseCase(repository, () => now));
}

describe("TermsController", () => {
  it("records the current version and gives it back", async () => {
    const controller = setup();
    expect(await controller.acceptedVersion(pilot)).toBeNull();
    expect(await controller.accept(pilot, { version: TERMS_VERSION })).toEqual({
      version: TERMS_VERSION,
      acceptedAt: now.toISOString(),
    });
    expect(await controller.acceptedVersion(pilot)).toBe(TERMS_VERSION);
  });

  it.each([undefined, null, "x", {}, { version: 1 }, { version: "2000-01-01" }])(
    "refuses %j",
    async (body) => {
      const controller = setup();
      expect(await controller.accept(pilot, body)).toMatchObject({ error: { code: "badRequest" } });
      expect(await controller.acceptedVersion(pilot)).toBeNull();
    },
  );
});
