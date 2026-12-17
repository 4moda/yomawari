import { describe, expect, expectTypeOf, it } from "vitest";
import { createToken, tokenName, type InjectionToken } from "./token";

describe("createToken", () => {
  it("returns the same Symbol.for symbol for the same name and preserves the phantom type", () => {
    const first = createToken<number>("di.test.port");
    const second = createToken<number>("di.test.port");
    const other = createToken<string>("di.test.other");

    expect(typeof first).toBe("symbol");
    expect(first).toBe(second);
    expect(first).not.toBe(other);
    expect(tokenName(first)).toBe("di.test.port");
    expectTypeOf(first).toEqualTypeOf<InjectionToken<number>>();
    expectTypeOf(other).toEqualTypeOf<InjectionToken<string>>();
  });

  it("rejects empty or whitespace-only token names", () => {
    expect(() => createToken("")).toThrow("Injection token name must not be empty");
    expect(() => createToken("   ")).toThrow("Injection token name must not be empty");
  });

  it("falls back to symbol description when a symbol is not in the global registry", () => {
    const local = Symbol("local.token") as InjectionToken<unknown>;
    expect(tokenName(local)).toBe("local.token");
  });
});
