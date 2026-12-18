import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { GetPlayerLocationUseCase } from "./get-player-location.usecase";
import { ESI_SCOPE_READ_LOCATION, type LocationSource } from "./location-source.port";

const auth = {
  characterId: toCharacterId(90000001),
  accessToken: "access-1",
  scopes: [ESI_SCOPE_READ_LOCATION],
};

function setup() {
  const fetchSystemId = vi.fn<LocationSource["fetchSystemId"]>(() =>
    Promise.resolve(toSystemId(30000142)),
  );
  return { fetchSystemId, useCase: new GetPlayerLocationUseCase({ fetchSystemId }) };
}

describe("GetPlayerLocationUseCase", () => {
  it("returns the system of a character who granted the location scope", async () => {
    const { fetchSystemId, useCase } = setup();

    expect(await useCase.execute(auth)).toEqual({ status: "located", systemId: 30000142 });
    expect(fetchSystemId).toHaveBeenCalledWith(auth.characterId, "access-1");
  });

  it("reports scopeMissing without asking ESI when there is no token or no scope", async () => {
    const { fetchSystemId, useCase } = setup();

    expect(await useCase.execute(null)).toEqual({ status: "scopeMissing" });
    expect(await useCase.execute({ ...auth, scopes: ["esi-characters.read_contacts.v1"] })).toEqual(
      { status: "scopeMissing" },
    );
    expect(fetchSystemId).not.toHaveBeenCalled();
  });

  it("rejects when the source fails", async () => {
    const useCase = new GetPlayerLocationUseCase({
      fetchSystemId: () => Promise.reject(new Error("ESI answered 503")),
    });

    await expect(useCase.execute(auth)).rejects.toThrow("ESI answered 503");
  });
});
