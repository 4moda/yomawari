import { AUTH_ME_PATH, type AuthMeResponse } from "@yomawari/shared/auth";

const TIMEOUT_MS = 10_000;

/** What the site uses from Google; each is left out when the site does not use it. */
export type SiteSettings = Pick<AuthMeResponse, "analyticsMeasurementId" | "adUnit">;

/**
 * The public settings of the site (ADR 0032, 0033), read as an anonymous visitor: without the
 * cookies, the server looks up no session. Empty when the server does not answer.
 */
export async function loadSiteSettings(
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<SiteSettings> {
  try {
    const response = await fetchFn(AUTH_ME_PATH, {
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return {};
    const { analyticsMeasurementId, adUnit } = (await response.json()) as Record<string, unknown>;
    return {
      ...(typeof analyticsMeasurementId === "string" ? { analyticsMeasurementId } : {}),
      ...(typeof adUnit === "string" ? { adUnit } : {}),
    };
  } catch {
    return {};
  }
}
