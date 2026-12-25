import { expect, it, vi } from "vitest";
import { analytics, crashed } from "./analytics";

it("asks, but sends nothing to Google away from the public address", () => {
  expect(analytics?.choice()).toBeNull();
  analytics?.choose("allowed");
  expect(document.head.querySelector('script[src*="googletagmanager"]')).toBeNull();
});

it("counts a crash and still reports its error", () => {
  const report = vi.fn();
  vi.stubGlobal("reportError", report);
  const error = new Error("broken");
  crashed(error);
  expect(report).toHaveBeenCalledExactlyOnceWith(error);
  vi.unstubAllGlobals();
});
