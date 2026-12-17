import { describe, expect, it } from "vitest";
import { Container } from "./container";
import { inject } from "./inject";
import { injectable, Lifecycle } from "./injectable";
import { createToken } from "./token";

describe("Container", () => {
  it("resolves useValue including null values", () => {
    const TEXT = createToken<string>("di.container.text");
    const OPTIONAL = createToken<string | null>("di.container.optional");
    const container = new Container();

    container.register(TEXT, { useValue: "hello" });
    container.register(OPTIONAL, { useValue: null });

    expect(container.resolve(TEXT)).toBe("hello");
    expect(container.resolve(OPTIONAL)).toBeNull();
  });

  it("resolves nested useClass dependencies and preserves optional default parameters", () => {
    const LABEL = createToken<string>("di.container.label");
    const LEAF = createToken<Leaf>("di.container.leaf");
    const ROOT = createToken<Root>("di.container.root");

    @injectable()
    class Leaf {
      constructor(
        @inject(LABEL) readonly label: string,
        readonly suffix = "!",
      ) {}
    }

    @injectable()
    class Root {
      constructor(@inject(LEAF) readonly leaf: Leaf) {}
    }

    const container = new Container();
    container.register(LABEL, { useValue: "jita" });
    container.register(LEAF, { useClass: Leaf });
    container.register(ROOT, { useClass: Root });

    const first = container.resolve(ROOT);
    const second = container.resolve(ROOT);

    expect(first).toBeInstanceOf(Root);
    expect(first.leaf).toBeInstanceOf(Leaf);
    expect(first.leaf.label).toBe("jita");
    expect(first.leaf.suffix).toBe("!");
    // Singleton by default: both resolves return the same instance.
    expect(second).toBe(first);
    expect(second.leaf).toBe(first.leaf);
  });

  it("isolates singletons per Container instance", () => {
    const BOX = createToken<Box>("di.container.box");

    @injectable()
    class Box {
      readonly value = 1;
    }

    const one = new Container();
    const two = new Container();
    one.register(BOX, { useClass: Box });
    two.register(BOX, { useClass: Box });

    expect(one.resolve(BOX)).not.toBe(two.resolve(BOX));
  });

  it("creates a fresh instance per resolve for Transient classes and factories", () => {
    const TRANSIENT_CLASS = createToken<Counter>("di.container.transient.class");
    const SINGLETON_FACTORY = createToken<number>("di.container.singleton.factory");
    const TRANSIENT_FACTORY = createToken<number>("di.container.transient.factory");

    let constructed = 0;
    @injectable(Lifecycle.Transient)
    class Counter {
      readonly id = ++constructed;
    }

    let factoryCalls = 0;
    let singletonFactoryCalls = 0;

    const container = new Container();
    container.register(TRANSIENT_CLASS, { useClass: Counter });
    container.register(SINGLETON_FACTORY, {
      useFactory: () => ++singletonFactoryCalls,
    });
    container.register(TRANSIENT_FACTORY, {
      useFactory: () => ++factoryCalls,
      lifecycle: Lifecycle.Transient,
    });

    expect(container.resolve(TRANSIENT_CLASS).id).toBe(1);
    expect(container.resolve(TRANSIENT_CLASS).id).toBe(2);
    expect(container.resolve(SINGLETON_FACTORY)).toBe(1);
    expect(container.resolve(SINGLETON_FACTORY)).toBe(1);
    expect(container.resolve(TRANSIENT_FACTORY)).toBe(1);
    expect(container.resolve(TRANSIENT_FACTORY)).toBe(2);
  });

  it("allows useFactory to resolve other tokens and caches null singleton results", () => {
    const FLAG = createToken<boolean>("di.container.flag");
    const DERIVED = createToken<string | null>("di.container.derived");
    let calls = 0;

    const container = new Container();
    container.register(FLAG, { useValue: false });
    container.register(DERIVED, {
      useFactory: (c) => {
        calls += 1;
        return c.resolve(FLAG) ? "on" : null;
      },
    });

    expect(container.resolve(DERIVED)).toBeNull();
    expect(container.resolve(DERIVED)).toBeNull();
    expect(calls).toBe(1);
  });

  it("invalidates a cached singleton when re-registering a token and clears everything on clear()", () => {
    const SERVICE = createToken<{ readonly name: string }>("di.container.swappable");

    @injectable()
    class FirstImpl {
      readonly name = "first";
    }

    @injectable()
    class SecondImpl {
      readonly name = "second";
    }

    const container = new Container();
    container.register(SERVICE, { useClass: FirstImpl });
    expect(container.resolve(SERVICE).name).toBe("first");

    container.register(SERVICE, { useClass: SecondImpl });
    expect(container.resolve(SERVICE).name).toBe("second");

    container.clear();
    expect(() => container.resolve(SERVICE)).toThrow(
      'No provider registered for token "di.container.swappable"',
    );
  });

  it("detects circular dependencies and cleans up state after throwing", () => {
    const A = createToken<ServiceA>("di.container.cycle.a");
    const B = createToken<ServiceB>("di.container.cycle.b");
    const OK = createToken<string>("di.container.cycle.ok");

    @injectable()
    class ServiceA {
      constructor(@inject(B) readonly b: ServiceB) {}
    }

    @injectable()
    class ServiceB {
      constructor(@inject(A) readonly a: ServiceA) {}
    }

    const container = new Container();
    container.register(A, { useClass: ServiceA });
    container.register(B, { useClass: ServiceB });
    container.register(OK, { useValue: "still works" });

    expect(() => container.resolve(A)).toThrow(
      "Circular dependency detected: di.container.cycle.a -> di.container.cycle.b -> di.container.cycle.a",
    );
    expect(container.resolve(OK)).toBe("still works");
  });

  it("throws clear errors for unregistered tokens, undecorated classes, and missing @inject", () => {
    const MISSING = createToken<string>("di.container.missing");
    const UNDECORATED = createToken<Plain>("di.container.undecorated");
    const NO_INJECT = createToken<MissingInject>("di.container.no-inject");

    class Plain {
      readonly ok = true;
    }

    @injectable()
    class MissingInject {
      constructor(readonly arg: string) {}
    }

    const container = new Container();
    container.register(UNDECORATED, { useClass: Plain });
    container.register(NO_INJECT, { useClass: MissingInject });

    expect(() => container.resolve(MISSING)).toThrow(
      'No provider registered for token "di.container.missing"',
    );
    expect(() => container.resolve(UNDECORATED)).toThrow(
      'Class "Plain" for token "di.container.undecorated" is not decorated with @injectable()',
    );
    expect(() => container.resolve(NO_INJECT)).toThrow(
      'Missing @inject() metadata for parameter #0 of "MissingInject" (token "di.container.no-inject")',
    );
  });
});
