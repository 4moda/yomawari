import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ControlGameClientUseCase } from "../../application/game-client/control-game-client.usecase";
import {
  ESI_SCOPE_READ_ONLINE,
  ESI_SCOPE_WRITE_WAYPOINT,
  type GameClient,
} from "../../application/game-client/game-client.port";
import { GameClientController } from "./game-client.controller";

const pilot = toCharacterId(90000001);
const esi = {
  token: {
    characterId: pilot,
    accessToken: "access-1",
    scopes: [ESI_SCOPE_WRITE_WAYPOINT, ESI_SCOPE_READ_ONLINE],
  },
};
const toJita = { systemId: 30000142, mode: "destination" };

function setup(fail = false) {
  const answer = () =>
    fail
      ? Promise.reject(
          Object.assign(new Error("ESI answered 502 at /ui/?destination_id=SENTINEL_SYSTEM"), {
            status: 502,
          }),
        )
      : Promise.resolve();
  const game = {
    setWaypoint: vi.fn<GameClient["setWaypoint"]>(answer),
    openInformation: vi.fn<GameClient["openInformation"]>(answer),
    isOnline: vi.fn<GameClient["isOnline"]>(async () => {
      await answer();
      return true;
    }),
  };
  const controller = new GameClientController(
    new ControlGameClientUseCase(game, { has: (id) => Promise.resolve(id === 30000142) }),
  );
  return { game, controller };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GameClientController", () => {
  it("sends a waypoint: the destination replaces the route, a waypoint does not", async () => {
    const { game, controller } = setup();

    expect(await controller.waypoint(toJita, esi)).toEqual({ status: "sent" });
    await controller.waypoint({ ...toJita, mode: "waypoint" }, esi);

    expect(game.setWaypoint.mock.calls.map(([, clear]) => clear)).toEqual([true, false]);
  });

  it("answers forbidden with reason scopeMissing for a session without the scope", async () => {
    const { controller } = setup();

    expect(await controller.information(toJita, esi)).toMatchObject({
      error: { code: "forbidden", reason: "scopeMissing" },
    });
  });

  it.each([
    ["no body", undefined, "badRequest"],
    ["a system id as text", { ...toJita, systemId: "30000142" }, "badRequest"],
    ["a negative system id", { ...toJita, systemId: -1 }, "badRequest"],
    ["a system id that is no integer", { ...toJita, systemId: 30000142.5 }, "badRequest"],
    ["another mode", { ...toJita, mode: "both" }, "badRequest"],
    ["a system that is not in the universe", { ...toJita, systemId: 30009999 }, "notFound"],
  ])("refuses %s and sends nothing", async (_what, body, code) => {
    const { game, controller } = setup();

    expect(await controller.waypoint(body, esi)).toMatchObject({ error: { code } });
    expect(game.setWaypoint).not.toHaveBeenCalled();
  });

  it("is unavailable when ESI or the token refresh fails, and logs no token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { game, controller } = setup(true);
    const unavailable = { error: { code: "unavailable" } };

    expect(await controller.waypoint(toJita, esi)).toMatchObject(unavailable);
    expect(warn.mock.calls).toEqual([
      ["Could not send a command to the game (event=game_command_failed, reason=http_502)"],
    ]);
    expect(await controller.waypoint(toJita, { token: null, refreshFailed: true })).toMatchObject(
      unavailable,
    );
    expect(game.setWaypoint).toHaveBeenCalledTimes(1);
  });

  it("does not call a command that got no answer in time failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const controller = new GameClientController({
      setWaypoint: () => Promise.reject(new DOMException("timed out", "TimeoutError")),
    } as unknown as ControlGameClientUseCase);

    expect(await controller.waypoint(toJita, esi)).toEqual({ status: "unknown" });
  });

  it("tells the online state, or null when it cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(await setup().controller.online(esi)).toEqual({ online: true });
    expect(await setup().controller.online({ token: null })).toEqual({ online: null });
    expect(await setup(true).controller.online(esi)).toEqual({ online: null });
  });
});
