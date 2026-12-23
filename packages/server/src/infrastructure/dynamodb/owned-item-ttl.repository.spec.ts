import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isExpiredItem, ownedItemTtl } from "./owned-item-ttl.repository";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

it("expires an item after a year, and never one without a TTL", () => {
  const item = ownedItemTtl();
  expect(item).toEqual({ ttl: { N: String(Date.parse("2027-12-23T12:00:00Z") / 1000) } });

  vi.setSystemTime(new Date("2027-12-23T11:59:59Z"));
  expect(isExpiredItem({ ...item })).toBe(false);
  vi.setSystemTime(new Date("2027-12-23T12:00:00Z"));
  expect(isExpiredItem({ ...item })).toBe(true);
  expect(isExpiredItem({})).toBe(false);
});
