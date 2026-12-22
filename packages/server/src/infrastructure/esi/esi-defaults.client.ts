/** Default User-Agent header sent on outgoing ESI requests. */
export const ESI_USER_AGENT = "yomawari";

/**
 * Default per-request timeout for ESI calls (ms).
 * Clients with different budgets (such as Ansiblex's shared 20 s call timeout) override it locally.
 */
export const ESI_TIMEOUT_MS = 10_000;
