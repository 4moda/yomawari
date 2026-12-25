import { describe, expect, it, vi } from "vitest";
import { loadMeasurementId } from "./analytics-settings.client";

const answering = (status: number, body: string) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));

describe("loadMeasurementId", () => {
  it("asks without the cookies", async () => {
    const fetchFn = answering(
      200,
      '{"loginAvailable":true,"session":null,"analyticsMeasurementId":"G-TEST"}',
    );
    expect(await loadMeasurementId(fetchFn)).toBe("G-TEST");
    expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/sessions/current",
      expect.objectContaining({ credentials: "omit" }),
    );
  });

  it.each([
    [200, '{"loginAvailable":true,"session":null}'],
    [200, '{"analyticsMeasurementId":1}'],
    [200, "null"],
    [200, "<html>"],
    [401, '{"analyticsMeasurementId":"G-TEST"}'],
  ])("has none after %i %s", async (status, body) => {
    expect(await loadMeasurementId(answering(status, body))).toBeUndefined();
  });

  it("has none when the server cannot be reached", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.reject(new Error("offline")));
    expect(await loadMeasurementId(fetchFn)).toBeUndefined();
  });
});
