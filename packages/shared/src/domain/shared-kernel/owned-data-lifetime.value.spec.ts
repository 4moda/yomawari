import { expect, it } from "vitest";
import { ownedDataExpiresAt } from "./owned-data-lifetime.value";

it("keeps owned data for 365 days", () => {
  expect(ownedDataExpiresAt(new Date("2026-12-23T12:00:00Z"))).toEqual(
    new Date("2027-12-23T12:00:00Z"),
  );
});
