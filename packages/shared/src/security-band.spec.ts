import { describe, expect, it } from "vitest";
import { isWormholeSystemId, securityBandOf } from "./security-band";

const kSpace = 30000142;

describe("securityBandOf", () => {
  it.each([
    [1.0, "high"],
    [0.45, "high"], // shown as 0.5
    [0.4499, "low"], // shown as 0.4
    [0.05, "low"], // shown as 0.1
    [0.0001, "low"], // shown as 0.1, not 0.0
    [0, "null"],
    [-0.0001, "null"], // shown as 0.0, never -0.0
    [-1.0, "null"],
  ] as const)("puts security status %s in %s", (securityStatus, band) => {
    expect(securityBandOf(kSpace, securityStatus)).toBe(band);
  });

  it.each([31000000, 31000005, 31999999])("puts J-space id %s in wormhole", (id) => {
    expect(securityBandOf(id, -1)).toBe("wormhole");
  });

  it.each([30999999, 32000000])("does not put id %s in wormhole", (id) => {
    expect(securityBandOf(id, -1)).toBe("null");
  });
});

describe("isWormholeSystemId", () => {
  it.each([
    [30999999, false],
    [31000000, true],
    [31999999, true],
    [32000000, false],
  ])("says %s is in J-space: %s", (id, expected) => {
    expect(isWormholeSystemId(id)).toBe(expected);
  });
});
