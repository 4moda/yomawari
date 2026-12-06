import { describe, expect, it } from "vitest";
import { createSdeVersion, InvalidSdeVersionError } from "./sde-version.value";

const version = { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" };

describe("createSdeVersion", () => {
  it("returns a frozen copy", () => {
    const sdeVersion = createSdeVersion(version);

    expect(sdeVersion).toEqual(version);
    expect(Object.isFrozen(sdeVersion)).toBe(true);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects build number %s", (buildNumber) => {
    expect(() => createSdeVersion({ ...version, buildNumber })).toThrow(InvalidSdeVersionError);
  });

  it.each(["", "2026-12-02", "2026-12-02T11:06:48+09:00", "2026-13-02T11:06:48Z"])(
    "rejects release date %j",
    (releaseDate) => {
      expect(() => createSdeVersion({ ...version, releaseDate })).toThrow(InvalidSdeVersionError);
    },
  );
});
