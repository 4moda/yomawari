import { apiError } from "@yomawari/shared/api-error";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { GetPlayerLocationUseCase } from "../../application/location/get-player-location.usecase";
import {
  ESI_SCOPE_READ_LOCATION,
  type LocationSource,
} from "../../application/location/location-source.port";
import { LocationController } from "./location.controller";

const token = {
  characterId: toCharacterId(90000001),
  accessToken: "access-1",
  scopes: [ESI_SCOPE_READ_LOCATION],
};
const unavailable = apiError("unavailable", "Location is temporarily unavailable");

function controller(fetchSystemId: LocationSource["fetchSystemId"]) {
  return new LocationController(new GetPlayerLocationUseCase({ fetchSystemId }));
}

const inJita = controller(() => Promise.resolve(toSystemId(30000142)));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LocationController", () => {
  it("answers the character's system, or forbidden scopeMissing without a token", async () => {
    expect(await inJita.current({ token })).toEqual({ systemId: 30000142 });
    expect(await inJita.current({ token: null })).toMatchObject({
      error: { code: "forbidden", reason: "scopeMissing" },
    });
  });

  it("is unavailable when the token refresh failed", async () => {
    expect(await inJita.current({ token: null, refreshFailed: true })).toEqual(unavailable);
  });

  it("is unavailable and logs no token when ESI fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = controller(() =>
      Promise.reject(
        Object.assign(new Error("ESI answered 503 at /characters/SENTINEL_PILOT/location"), {
          status: 503,
        }),
      ),
    );

    expect(await failing.current({ token })).toEqual(unavailable);
    expect(warn.mock.calls).toEqual([
      ["Could not load character location (event=location_failed, reason=http_503)"],
    ]);
  });
});
