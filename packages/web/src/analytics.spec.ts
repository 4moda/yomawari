import { afterEach, expect, it, vi } from "vitest";
import { analytics, configureAnalytics, crashed, loadAdUnit } from "./analytics";

const scripts = () => document.head.querySelectorAll('script[src*="googletagmanager"]');

afterEach(() => {
  vi.unstubAllGlobals();
});

it("asks the server for the settings once, and only after the visitor allowed counting", async () => {
  const fetchFn = vi.fn(() =>
    Promise.resolve(
      new Response('{"analyticsMeasurementId":"G-TEST","adUnit":"ca-pub-1/2"}', { status: 200 }),
    ),
  );
  vi.stubGlobal("fetch", fetchFn);
  await configureAnalytics();
  analytics?.choose("refused");
  await configureAnalytics();
  expect(await loadAdUnit()).toBeUndefined();
  expect(fetchFn).not.toHaveBeenCalled();

  analytics?.choose("allowed");
  await Promise.all([configureAnalytics(), configureAnalytics()]);
  expect(await loadAdUnit()).toBe("ca-pub-1/2");
  expect(fetchFn).toHaveBeenCalledOnce();
  expect(scripts()).toHaveLength(1);
});

it("counts a crash and still reports its error", () => {
  const report = vi.fn();
  vi.stubGlobal("reportError", report);
  const error = new Error("broken");
  crashed(error);
  expect(report).toHaveBeenCalledExactlyOnceWith(error);
});
