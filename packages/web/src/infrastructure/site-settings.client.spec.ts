import { describe, expect, it, vi } from "vitest";
import { loadSiteSettings } from "./site-settings.client";

const answering = (status: number, body: string) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));

describe("loadSiteSettings", () => {
  it("asks without the cookies", async () => {
    const settings = { analyticsMeasurementId: "G-TEST", adUnit: "ca-pub-1/2" };
    const fetchFn = answering(
      200,
      JSON.stringify({ loginAvailable: true, session: null, ...settings }),
    );
    expect(await loadSiteSettings(fetchFn)).toEqual(settings);
    expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/sessions/current",
      expect.objectContaining({ credentials: "omit" }),
    );
  });

  it.each([
    [200, '{"loginAvailable":true,"session":null}'],
    [200, '{"analyticsMeasurementId":1,"adUnit":null}'],
    [200, "null"],
    [200, "<html>"],
    [401, '{"analyticsMeasurementId":"G-TEST"}'],
  ])("has none after %i %s", async (status, body) => {
    expect(await loadSiteSettings(answering(status, body))).toEqual({});
  });

  it("has none when the server cannot be reached", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.reject(new Error("offline")));
    expect(await loadSiteSettings(fetchFn)).toEqual({});
  });
});
