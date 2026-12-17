import { describe, expect, it } from "vitest";
import { getInjectableLifecycle, injectable, Lifecycle } from "./injectable";

describe("injectable", () => {
  it("defaults to Singleton lifecycle", () => {
    @injectable()
    class DefaultService {
      readonly kind = "default";
    }

    expect(getInjectableLifecycle(DefaultService)).toBe(Lifecycle.Singleton);
  });

  it("records an explicit Transient lifecycle", () => {
    @injectable(Lifecycle.Transient)
    class TransientService {
      readonly kind = "transient";
    }

    expect(getInjectableLifecycle(TransientService)).toBe(Lifecycle.Transient);
  });

  it("returns undefined for undecorated classes and leaves direct construction intact", () => {
    class PlainService {
      constructor(readonly value: number) {}
    }

    @injectable()
    class DecoratedService {
      constructor(readonly value: number) {}
    }

    expect(getInjectableLifecycle(PlainService)).toBeUndefined();
    const instance = new DecoratedService(42);
    expect(instance).toBeInstanceOf(DecoratedService);
    expect(instance.value).toBe(42);
  });
});
