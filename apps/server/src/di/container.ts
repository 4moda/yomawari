import { getInjectTokens } from "./inject";
import { getInjectableLifecycle, Lifecycle, type Constructor } from "./injectable";
import { tokenName, type InjectionToken } from "./token";

export interface ClassProvider<T> {
  readonly useClass: Constructor<T>;
}

export interface FactoryProvider<T> {
  readonly useFactory: (container: Container) => T;
  readonly lifecycle?: Lifecycle;
}

export interface ValueProvider<T> {
  readonly useValue: T;
}

export type Provider<T> = ClassProvider<T> | FactoryProvider<T> | ValueProvider<T>;

/**
 * Lightweight, instantiable DI container.
 * Holds registrations and singleton instances per container (no global mutable state).
 */
export class Container {
  private readonly providers = new Map<InjectionToken<unknown>, Provider<unknown>>();
  private readonly singletons = new Map<InjectionToken<unknown>, unknown>();
  private readonly resolving: InjectionToken<unknown>[] = [];

  /** Registers (or replaces) the provider for a token, clearing any cached singleton for it. */
  register<T>(token: InjectionToken<T>, provider: Provider<NoInfer<T>>): void {
    this.providers.set(token, provider);
    this.singletons.delete(token);
  }

  /** Resolves a registered token, instantiating classes via `@injectable` / `@inject` metadata. */
  resolve<T>(token: InjectionToken<T>): T {
    const provider = this.providers.get(token);
    if (provider === undefined) {
      throw new Error(`No provider registered for token "${tokenName(token)}"`);
    }
    if ("useValue" in provider) {
      return provider.useValue as T;
    }
    if (this.singletons.has(token)) {
      return this.singletons.get(token) as T;
    }
    if (this.resolving.includes(token)) {
      const cycleStart = this.resolving.indexOf(token);
      const chain = [...this.resolving.slice(cycleStart), token].map(tokenName).join(" -> ");
      throw new Error(`Circular dependency detected: ${chain}`);
    }

    this.resolving.push(token);
    try {
      if ("useFactory" in provider) {
        const lifecycle = provider.lifecycle ?? Lifecycle.Singleton;
        const instance = provider.useFactory(this);
        if (lifecycle === Lifecycle.Singleton) {
          this.singletons.set(token, instance);
        }
        return instance as T;
      }

      const ctor = provider.useClass;
      const lifecycle = getInjectableLifecycle(ctor);
      if (lifecycle === undefined) {
        throw new Error(
          `Class "${classNameOf(ctor)}" for token "${tokenName(token)}" is not decorated with @injectable()`,
        );
      }

      const paramTokens = getInjectTokens(ctor);
      const argCount = requiredArgCount(ctor, paramTokens);
      const args: unknown[] = [];
      for (let index = 0; index < argCount; index += 1) {
        const dependencyToken = paramTokens.get(index);
        if (dependencyToken === undefined) {
          throw new Error(
            `Missing @inject() metadata for parameter #${String(index)} of "${classNameOf(ctor)}" (token "${tokenName(token)}")`,
          );
        }
        args.push(this.resolve(dependencyToken));
      }

      const instance = new ctor(...(args as never[]));
      if (lifecycle === Lifecycle.Singleton) {
        this.singletons.set(token, instance);
      }
      return instance as T;
    } finally {
      this.resolving.pop();
    }
  }

  /** Removes all registrations and cached singletons. */
  clear(): void {
    this.providers.clear();
    this.singletons.clear();
  }
}

function classNameOf(ctor: Constructor): string {
  return ctor.name || "(anonymous)";
}

/**
 * Number of arguments to pass to `ctor`: covers every required parameter (`ctor.length`, which
 * stops before the first parameter with a default value) and any higher-index `@inject` parameter.
 */
function requiredArgCount(
  ctor: Constructor,
  paramTokens: ReadonlyMap<number, InjectionToken<unknown>>,
): number {
  let count = ctor.length;
  for (const index of paramTokens.keys()) {
    if (index + 1 > count) count = index + 1;
  }
  return count;
}
