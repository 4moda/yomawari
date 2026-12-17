import { describe, expect, it } from "vitest";
import { getInjectTokens, inject } from "./inject";
import { createToken } from "./token";

const FIRST = createToken<string>("di.inject.test.first");
const SECOND = createToken<number>("di.inject.test.second");

describe("inject", () => {
  it("stores tokens by constructor parameter index without affecting direct construction", () => {
    class Example {
      constructor(
        @inject(FIRST) readonly first: string,
        @inject(SECOND) readonly second: number,
        readonly optional = "default",
      ) {}
    }

    const tokens = getInjectTokens(Example);
    expect(tokens.get(0)).toBe(FIRST);
    expect(tokens.get(1)).toBe(SECOND);
    expect(tokens.has(2)).toBe(false);

    const direct = new Example("a", 7);
    expect(direct).toEqual({ first: "a", second: 7, optional: "default" });
  });

  it("returns an empty map for classes without @inject parameters", () => {
    class NoParams {
      readonly ok = true;
    }

    expect(getInjectTokens(NoParams).size).toBe(0);
  });

  it("throws when applied to a method parameter instead of a constructor parameter", () => {
    expect(() => {
      class BadMethod {
        run(@inject(FIRST) value: string): string {
          return value;
        }
      }
      return BadMethod;
    }).toThrow("@inject can only be used on constructor parameters");
  });
});
