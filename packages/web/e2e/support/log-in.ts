import { expect, type Page } from "@playwright/test";
import { TERMS_VERSION, termsAcceptancePath } from "@yomawari/shared/terms";

/** Logs in through the real API with the fake provider, as a pilot who accepted the terms. */
export async function logIn(page: Page): Promise<void> {
  const login = await page.request.get("/api/auth/login");
  expect(login.ok()).toBe(true);
  const accepted = await page.request.put(termsAcceptancePath(90000001), {
    headers: { Origin: new URL(login.url()).origin },
    data: { version: TERMS_VERSION },
  });
  expect(accepted.ok()).toBe(true);
}
