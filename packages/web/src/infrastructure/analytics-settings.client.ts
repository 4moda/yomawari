import { AUTH_ME_PATH, type AuthMeResponse } from "@yomawari/shared/auth";

const TIMEOUT_MS = 10_000;

/**
 * The site's Google Analytics ID (ADR 0032), read as an anonymous visitor: without the cookies, the
 * server looks up no session. Undefined when the site has none or does not answer.
 */
export async function loadMeasurementId(
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<string | undefined> {
  try {
    const response = await fetchFn(AUTH_ME_PATH, {
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const { analyticsMeasurementId } = (await response.json()) as Partial<AuthMeResponse>;
    return typeof analyticsMeasurementId === "string" ? analyticsMeasurementId : undefined;
  } catch {
    return undefined;
  }
}
