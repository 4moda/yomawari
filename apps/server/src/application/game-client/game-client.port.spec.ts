import { describe, expect, it } from "vitest";
import {
  ESI_SCOPE_OPEN_WINDOW,
  ESI_SCOPE_READ_ONLINE,
  ESI_SCOPE_WRITE_WAYPOINT,
  GAME_CLIENT_TOKEN,
  KNOWN_TARGETS_TOKEN,
} from "./game-client.port";

describe("game client ports", () => {
  it("names the scopes it needs and has a token each", () => {
    expect([ESI_SCOPE_WRITE_WAYPOINT, ESI_SCOPE_OPEN_WINDOW, ESI_SCOPE_READ_ONLINE]).toEqual([
      "esi-ui.write_waypoint.v1",
      "esi-ui.open_window.v1",
      "esi-location.read_online.v1",
    ]);
    expect(GAME_CLIENT_TOKEN).not.toBe(KNOWN_TARGETS_TOKEN);
  });
});
