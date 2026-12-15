import type { Page } from "@playwright/test";

/** Opens the search by its button on the map, and gives its box. */
export async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Search systems" }).click();
  return page.getByLabel("Find a system");
}
