import { expect, it } from "vitest";
import { analytics } from "./analytics";

it("asks, but sends nothing to Google away from the public address", () => {
  expect(analytics?.choice()).toBeNull();
  analytics?.choose("allowed");
  expect(document.head.querySelector('script[src*="googletagmanager"]')).toBeNull();
});
