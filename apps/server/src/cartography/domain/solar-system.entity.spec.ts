import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  createSolarSystem,
  InvalidSolarSystemError,
  type SolarSystem,
} from "./solar-system.entity";

const jita: SolarSystem = {
  id: toSystemId(30000142),
  name: "Jita",
  securityStatus: 0.946,
  regionId: 10000002,
  constellationId: 20000020,
  position: { x: 1, y: 2, z: 3 },
  position2D: { x: 4, y: 5 },
};

describe("createSolarSystem", () => {
  it("returns a frozen copy, positions included", () => {
    const system = createSolarSystem(jita);

    expect(system).toEqual(jita);
    expect(Object.isFrozen(system)).toBe(true);
    expect(Object.isFrozen(system.position)).toBe(true);
    expect(Object.isFrozen(system.position2D)).toBe(true);
  });

  it("keeps a missing position2D as null", () => {
    expect(createSolarSystem({ ...jita, position2D: null }).position2D).toBeNull();
  });

  it("rejects an empty name", () => {
    expect(() => createSolarSystem({ ...jita, name: " " })).toThrow(InvalidSolarSystemError);
  });

  it.each([-1.01, 1.01, Number.NaN])("rejects security status %s", (securityStatus) => {
    expect(() => createSolarSystem({ ...jita, securityStatus })).toThrow(InvalidSolarSystemError);
  });
});
