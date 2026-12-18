import { describe, expect, it } from "vitest";
import {
  GAME_INFORMATION_PATH,
  GAME_ONLINE_PATH,
  GAME_WAYPOINT_PATH,
  WAYPOINT_MODES,
  gameInformationPath,
  gameOnlinePath,
  gameWaypointPath,
} from "./game-client";

describe("game client API", () => {
  it("has character-scoped v1 paths and two waypoint modes", () => {
    expect(GAME_ONLINE_PATH).toBe("/api/v1/characters/:characterId/online-status");
    expect(GAME_WAYPOINT_PATH).toBe("/api/v1/characters/:characterId/waypoints");
    expect(GAME_INFORMATION_PATH).toBe("/api/v1/characters/:characterId/information-windows");
    expect(gameOnlinePath(42)).toBe("/api/v1/characters/42/online-status");
    expect(gameWaypointPath(42)).toBe("/api/v1/characters/42/waypoints");
    expect(gameInformationPath(42)).toBe("/api/v1/characters/42/information-windows");
    expect(WAYPOINT_MODES).toEqual(["destination", "waypoint"]);
  });
});
