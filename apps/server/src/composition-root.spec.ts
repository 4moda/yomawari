import { describe, expect, it } from "vitest";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { createApp } from "./composition-root";

describe("createApp", () => {
  it("serves the health check", async () => {
    const response = await createApp().request(HEALTH_PATH);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("returns 404 for unknown paths", async () => {
    const response = await createApp().request("/api/unknown");

    expect(response.status).toBe(404);
  });
});
