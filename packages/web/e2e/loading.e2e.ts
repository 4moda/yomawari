import { expect, test } from "./support/browser.fixture";
import { latestFile } from "./support/recent-kills";

test("the first load holds the place of the map and the list, and is gone with the answers (server mocked)", async ({
  page,
}) => {
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/data/universe.json", async (route) => {
    await answered;
    await route.continue();
  });
  await page.route("**/killmails/v1/latest.json", async (route) => {
    await answered;
    await route.fulfill({ json: latestFile([]) });
  });

  await page.goto("/");
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed.getByRole("status").filter({ hasText: "Loading reports…" })).toBeVisible();
  await expect(feed).not.toContainText("No reports");
  await expect(page.getByText("Once it is here, click a system")).toBeVisible();
  await expect(page).toHaveScreenshot("loading.png");
  const sort = feed.getByRole("combobox").first();
  const before = await sort.boundingBox();

  answer();
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await expect(feed).not.toContainText("Loading reports…");
  expect(await sort.boundingBox()).toEqual(before);
});
