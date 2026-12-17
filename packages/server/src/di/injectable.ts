/** Controls whether the container caches one instance or creates a new one per resolve. */
export const Lifecycle = {
  Singleton: "singleton",
  Transient: "transient",
} as const;

export type Lifecycle = (typeof Lifecycle)[keyof typeof Lifecycle];

/** Any constructible class (accepts constructors with any parameter list). */
export type Constructor<T = unknown> = new (...args: never[]) => T;

const lifecycles = new WeakMap<Constructor, Lifecycle>();

/** Marks a class as constructible by the DI container, with Singleton lifecycle by default. */
export function injectable(lifecycle: Lifecycle = Lifecycle.Singleton) {
  return (target: Constructor): void => {
    lifecycles.set(target, lifecycle);
  };
}

/** Reads the lifecycle registered by `@injectable()`, or `undefined` if undecorated. */
export function getInjectableLifecycle(target: Constructor): Lifecycle | undefined {
  return lifecycles.get(target);
}
