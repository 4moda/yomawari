import { expect, test } from "./support/browser.fixture";

const LIGHT = "rgb(246, 248, 250)";
const DARK = "rgb(15, 20, 25)";

test("the theme chosen in the settings stays after a reload and reaches the feed's window", async ({
  page,
}) => {
  let stored = {
    intelChannels: [],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
  };
  let answering = true;
  await page.route("**/api/v1/characters/*/settings", (route) => {
    if (!answering) return route.fulfill({ status: 503 });
    if (route.request().method() === "PUT") {
      stored = route.request().postDataJSON() as typeof stored;
    }
    return route.fulfill({ json: stored });
  });
  await page.goto("/");
  const html = page.locator("html");
  await expect(
    page.getByRole("img", { name: "Universe map" }).getByText("The Forge", { exact: true }),
  ).toBeVisible();
  await expect(html).toHaveCSS("background-color", DARK);

  const dialog = page.getByRole("dialog", { name: "Settings" });
  const choose = async (theme: string) => {
    await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
    await dialog.getByRole("button", { name: "General", exact: true }).click();
    await dialog.getByLabel("Theme", { exact: true }).selectOption(theme);
    await dialog.getByRole("button", { name: "Save settings" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Settings saved.");
  };
  const close = () => dialog.getByRole("button", { name: "Close settings" }).click();

  await choose("Light");
  await expect(html).toHaveCSS("background-color", LIGHT);
  await expect(html).toHaveCSS("color-scheme", "light");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-light.png", {
    mask: [page.getByRole("banner").locator("img")],
  });
  await close();

  // A new visit starts light, before (here: without) an answer from the settings.
  answering = false;
  await page.reload();
  await expect(html).toHaveCSS("background-color", LIGHT);
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(html).toHaveCSS("background-color", LIGHT);
  answering = true;
  await page.reload();

  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Open the feed in its own window" }).click();
  const own = (await opened).locator("html");
  await expect(own).toHaveCSS("background-color", LIGHT);
  await expect(own).toHaveCSS("color-scheme", "light");
  await choose("Dark");
  await expect(html).toHaveCSS("background-color", DARK);
  await expect(own).toHaveCSS("background-color", DARK);
});
