declare const TOKEN_TYPE: unique symbol;

/**
 * Typed key for registering and resolving a dependency in the DI container.
 * At runtime it is a `Symbol.for` symbol; the phantom property binds it to `T` at compile time.
 */
export type InjectionToken<T> = symbol & { readonly [TOKEN_TYPE]: T };

/** Creates a typed injection token backed by `Symbol.for(name)`. */
export function createToken<T>(name: string): InjectionToken<T> {
  if (name.trim() === "") {
    throw new Error("Injection token name must not be empty");
  }
  return Symbol.for(name) as InjectionToken<T>;
}

/** Human-readable label for a token, used in container error messages. */
export function tokenName(token: InjectionToken<unknown>): string {
  return Symbol.keyFor(token) ?? token.description ?? String(token);
}
