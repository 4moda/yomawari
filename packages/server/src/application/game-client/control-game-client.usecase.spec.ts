import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { ControlGameClientUseCase } from "./control-game-client.usecase";
import {
  ESI_SCOPE_OPEN_WINDOW,
  ESI_SCOPE_READ_ONLINE,
  ESI_SCOPE_WRITE_WAYPOINT,
  type GameClient,
  type KnownTargets,
} from "./game-client.port";

const jita = toSystemId(30000142);
const elsewhere = toSystemId(30009999);
const auth = (...scopes: string[]) => ({
  characterId: toCharacterId(90000001),
  accessToken: "access-1",
  scopes,
});

function setup() {
  const game = {
    setWaypoint: vi.fn<GameClient["setWaypoint"]>(() => Promise.resolve()),
    openInformation: vi.fn<GameClient["openInformation"]>(() => Promise.resolve()),
    isOnline: vi.fn<GameClient["isOnline"]>(() => Promise.resolve(false)),
  };
  const targets = { has: vi.fn<KnownTargets["has"]>((id) => Promise.resolve(id === jita)) };
  const useCase = new ControlGameClientUseCase(game, targets);
  return { game, targets, useCase };
}

describe("ControlGameClientUseCase", () => {
  it("sends a command with the character's token", async () => {
    const { game, useCase } = setup();

    expect(await useCase.setWaypoint(jita, true, auth(ESI_SCOPE_WRITE_WAYPOINT))).toEqual({
      status: "sent",
    });
    expect(await useCase.showInformation(jita, auth(ESI_SCOPE_OPEN_WINDOW))).toEqual({
      status: "sent",
    });
    expect(game.setWaypoint).toHaveBeenCalledExactlyOnceWith(jita, true, "access-1");
    expect(game.openInformation).toHaveBeenCalledExactlyOnceWith(jita, "access-1");
  });

  it("sends nothing without the scope, the token or a known system", async () => {
    const { game, useCase } = setup();

    expect(await useCase.setWaypoint(jita, false, auth(ESI_SCOPE_OPEN_WINDOW))).toEqual({
      status: "scopeMissing",
    });
    expect(await useCase.showInformation(jita, null)).toEqual({ status: "scopeMissing" });
    expect(await useCase.setWaypoint(elsewhere, true, auth(ESI_SCOPE_WRITE_WAYPOINT))).toEqual({
      status: "unknownSystem",
    });
    expect(game.setWaypoint).not.toHaveBeenCalled();
    expect(game.openInformation).not.toHaveBeenCalled();
  });

  it("tells whether the character is online only with the scope, without asking for the systems", async () => {
    const { game, targets, useCase } = setup();

    expect(await useCase.isOnline(auth())).toBeNull();
    expect(await useCase.isOnline(null)).toBeNull();
    expect(game.isOnline).not.toHaveBeenCalled();
    expect(await useCase.isOnline(auth(ESI_SCOPE_READ_ONLINE))).toBe(false);
    expect(targets.has).not.toHaveBeenCalled();
  });
});
