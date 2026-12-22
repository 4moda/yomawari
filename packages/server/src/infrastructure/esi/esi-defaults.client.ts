/** Default User-Agent header sent on outgoing ESI requests. */
export const ESI_USER_AGENT = "yomawari";

/** Host of the current ESI, whose requests pin `X-Compatibility-Date` instead of using `/latest`. */
export const ESI_ORIGIN = "https://esi.evetech.net";
/** Check https://esi.evetech.net/meta/changelog for removed routes before moving this date. */
export const ESI_COMPATIBILITY_DATE = "2026-11-19";

/**
 * Default per-request timeout for ESI calls (ms).
 * Clients with different budgets (such as Ansiblex's shared 20 s call timeout) override it locally.
 */
export const ESI_TIMEOUT_MS = 10_000;

/**
 * Drops entries past their expiry. Call it before adding one: a warm Lambda would otherwise keep
 * the contacts and location of every player it has ever answered.
 */
export function deleteExpired<K>(
  cache: Map<K, { readonly expiresAtMs: number }>,
  nowMs: number,
): void {
  for (const [key, { expiresAtMs }] of cache) if (expiresAtMs <= nowMs) cache.delete(key);
}
