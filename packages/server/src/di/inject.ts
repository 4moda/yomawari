import type { Constructor } from "./injectable";
import type { InjectionToken } from "./token";

const injectTokens = new WeakMap<object, Map<number, InjectionToken<unknown>>>();
const EMPTY_TOKENS: ReadonlyMap<number, InjectionToken<unknown>> = new Map();

/**
 * Parameter decorator that binds a constructor parameter to an injection token.
 * Stored in a WeakMap keyed by constructor (no `reflect-metadata`).
 */
export function inject(token: InjectionToken<unknown>) {
  return (
    target: object,
    propertyKey: string | symbol | undefined,
    parameterIndex: number,
  ): void => {
    if (propertyKey !== undefined || typeof target !== "function") {
      throw new Error("@inject can only be used on constructor parameters");
    }
    let params = injectTokens.get(target);
    if (params === undefined) {
      params = new Map<number, InjectionToken<unknown>>();
      injectTokens.set(target, params);
    }
    params.set(parameterIndex, token);
  };
}

/** Returns the constructor parameter index -> token map recorded by `@inject()`. */
export function getInjectTokens(target: Constructor): ReadonlyMap<number, InjectionToken<unknown>> {
  return injectTokens.get(target) ?? EMPTY_TOKENS;
}
