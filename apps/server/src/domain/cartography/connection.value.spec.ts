import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createConnection, SelfLoopError } from "./connection.value";

const jita = toSystemId(30000142);
const perimeter = toSystemId(30000144);

describe("createConnection", () => {
  it("returns a frozen connection", () => {
    const connection = createConnection(jita, perimeter, "stargate");

    expect(connection).toEqual({ from: jita, to: perimeter, kind: "stargate" });
    expect(Object.isFrozen(connection)).toBe(true);
  });

  it.each(["stargate", "jumpBridge"] as const)("rejects a %s from a system to itself", (kind) => {
    expect(() => createConnection(jita, jita, kind)).toThrow(SelfLoopError);
  });
});
