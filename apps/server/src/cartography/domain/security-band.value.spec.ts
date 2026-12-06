import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { securityBandOf } from "./security-band.value";

const kSpace = toSystemId(30000142);

describe("securityBandOf", () => {
  it.each([
    [1.0, "high"],
    [0.45, "high"], // shows as 0.5
    [0.4499, "low"], // shows as 0.4
    [0.01, "low"], // shows as 0.1
    [0, "null"],
    [-0.01, "null"],
    [-1.0, "null"],
  ] as const)("puts security status %s in %s", (securityStatus, band) => {
    expect(securityBandOf({ id: kSpace, securityStatus })).toBe(band);
  });

  it.each([31000000, 31000005, 31999999])("puts J-space id %s in wormhole", (id) => {
    expect(securityBandOf({ id: toSystemId(id), securityStatus: -1 })).toBe("wormhole");
  });

  it.each([30999999, 32000000])("does not put id %s in wormhole", (id) => {
    expect(securityBandOf({ id: toSystemId(id), securityStatus: -1 })).toBe("null");
  });
});
