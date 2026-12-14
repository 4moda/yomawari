import { describe, expect, it } from "vitest";
import {
  GAME_INFORMATION_PATH,
  GAME_ONLINE_PATH,
  GAME_WAYPOINT_PATH,
  WAYPOINT_MODES,
} from "./game-client";

describe("game client API", () => {
  it("has its paths under /api/game and two waypoint modes", () => {
    for (const path of [GAME_ONLINE_PATH, GAME_WAYPOINT_PATH, GAME_INFORMATION_PATH]) {
      expect(path).toMatch(/^\/api\/game\//);
    }
    expect(WAYPOINT_MODES).toEqual(["destination", "waypoint"]);
  });
});
