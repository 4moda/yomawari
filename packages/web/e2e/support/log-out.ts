import type { Page } from "@playwright/test";

/** Logs out by the menu under the character's portrait. */
export async function logOut(page: Page) {
  await page.getByLabel(/^Characters: /).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
}
