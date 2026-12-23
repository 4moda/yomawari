import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import { SettingsApiClient } from "./settings-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const sample: SettingsDto = {
  intelChannels: ["Delve Intel", "Querious Intel"],
  watchRange: 4,
  reportMinutes: 15,
  alertJumps: 5,
  alertSound: true,
  theme: "dark",
  locale: "en",
};

describe("SettingsApiClient", () => {
  it("loads the user's settings with GET", async () => {
    const fetchFn = answering(200, sample);

    const result = await new SettingsApiClient(fetchFn).get(90000001);

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/characters/90000001/settings");
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("accepts settings with an empty intelChannels list", async () => {
    const emptyChannels: SettingsDto = { ...sample, intelChannels: [] };
    const fetchFn = answering(200, emptyChannels);

    expect(await new SettingsApiClient(fetchFn).get(90000001)).toEqual({
      kind: "ok",
      value: emptyChannels,
    });
  });

  it("reads the dark theme from a server that sends none", async () => {
    const old = { ...sample, theme: undefined };

    expect(await new SettingsApiClient(answering(200, old)).get(90000001)).toEqual({
      kind: "ok",
      value: { ...sample, theme: "dark" },
    });
  });

  it("saves settings with PUT and JSON content type", async () => {
    const fetchFn = answering(200, sample);

    const result = await new SettingsApiClient(fetchFn).update(90000001, sample);

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/characters/90000001/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sample),
    });
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it.each([
    ["unauthorized", 401, "unauthorized", "Login required"],
    ["badRequest", 400, "badRequest", "Invalid watchRange"],
    ["forbidden", 403, "forbidden", "Other origin"],
  ] as const)("returns the %s error code from an error body", async (_name, status, code, msg) => {
    const fetchFn = answering(status, { error: { code, message: msg } });

    expect(await new SettingsApiClient(fetchFn).get(90000001)).toEqual({ kind: "error", code });
  });

  it.each([
    ["an unknown theme", 200, { ...sample, theme: "blue" }],
    ["an unsupported locale", 200, { ...sample, locale: "ja" }],
    ["an out-of-range watchRange", 200, { ...sample, watchRange: 11 }],
    ["a non-integer watchRange", 200, { ...sample, watchRange: 2.5 }],
    [
      "a reportMinutes that is not a choice",
      200,
      { ...sample, reportMinutes: 20, alertJumps: 5, alertSound: true },
    ],
    ["non-string intelChannels", 200, { ...sample, intelChannels: [123] }],
    ["a failed status without an error body", 502, sample],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new SettingsApiClient(answering(status, body)).get(90000001)).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or non-JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const brokenJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{broken", { status: 200 })),
    );
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new SettingsApiClient(offline).get(90000001)).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new SettingsApiClient(brokenJson).get(90000001)).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new SettingsApiClient(notJson).update(90000001, sample)).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
