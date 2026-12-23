import { expect, type Page, type PageAssertionsToHaveScreenshotOptions } from "@playwright/test";

/** The same screen in the light theme, then dark again. theme.e2e.ts chooses it in the settings. */
export async function expectLightScreenshot(
  page: Page,
  name: string,
  options?: PageAssertionsToHaveScreenshotOptions,
): Promise<void> {
  const show = (theme: string) =>
    page.evaluate((to) => {
      document.documentElement.dataset["theme"] = to;
    }, theme);
  await show("light");
  await expect(page).toHaveScreenshot(name, options);
  await show("dark");
}
