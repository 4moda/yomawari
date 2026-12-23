import { expect, it } from "vitest";
import { isOwnedDataExpired, ownedDataExpirySeconds } from "./owned-data-lifetime.value";

it("expires owned data after 365 days, and never data without an expiry", () => {
  const seconds = ownedDataExpirySeconds(new Date("2026-12-23T12:00:00Z"));
  expect(seconds).toBe(Date.parse("2027-12-23T12:00:00Z") / 1000);
  expect(isOwnedDataExpired(String(seconds), new Date("2027-12-23T11:59:59Z"))).toBe(false);
  expect(isOwnedDataExpired(String(seconds), new Date("2027-12-23T12:00:00Z"))).toBe(true);
  expect(isOwnedDataExpired(undefined, new Date("2100-01-01T00:00:00Z"))).toBe(false);
});
