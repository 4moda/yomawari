import { expect, test } from "./support/browser.fixture";
import { useSyntheticLogFolder } from "./support/intel-logs";

test.use({ guide: "open" });

test("a new user is led to the folder and the channel (server mocked)", async ({ page }) => {
  let stored: object = {
    intelChannels: [],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
  };
  await page.route("**/api/v1/characters/*/settings", (route) => {
    if (route.request().method() === "PUT") stored = route.request().postDataJSON() as object;
    return route.fulfill({ json: stored });
  });
  await useSyntheticLogFolder(page);
  await page.goto("/");

  const banner = page.getByRole("banner");
  const guide = banner.getByRole("status").filter({ hasText: "Set up intel reports" });
  await expect(guide).toBeVisible();
  await expect(page.getByText("No reports in the last 10 minutes")).toBeVisible();
  const header = { clip: { x: 640, y: 0, width: 640, height: 320 } };
  await expect(page).toHaveScreenshot("first-time-guide.png", header);

  // The volume slider opens over the guide: a trial click fails when something covers it.
  await banner.getByRole("button", { name: "Mute alerts" }).hover();
  await banner.getByRole("slider").click({ trial: true });
  await expect(page).toHaveScreenshot("first-time-guide-volume.png", header);

  await guide.getByRole("link", { name: "Open settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByText("Start here: choose the folder.")).toBeVisible();
  await expect(settings).toHaveScreenshot("first-time-guide-folder.png");
  await settings.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(settings.getByText("Next: type your intel channel’s name.")).toBeVisible();
  await expect(settings).toHaveScreenshot("first-time-guide-channel.png");

  // Half done: the header still says what is left.
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(guide.getByRole("img", { name: "Done" })).toHaveCount(1);
  await expect(page).toHaveScreenshot("first-time-guide-half.png", header);

  // The settings icon stays usable beside the guide.
  await banner.getByRole("link", { name: "Settings", exact: true }).click();
  await settings.getByRole("combobox", { name: "Add an intel channel" }).fill("North Intel");
  await settings.getByRole("button", { name: "Add" }).click();
  await expect(settings.getByRole("button", { name: "Remove North Intel" })).toBeVisible();
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(guide).toHaveCount(0);
});

test("the guide stays closed after a reload, on a narrow screen too (server mocked)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const guide = page.getByRole("status").filter({ hasText: "Set up intel reports" });
  await expect(guide).toBeVisible();
  await expect(guide).toBeInViewport({ ratio: 1 });

  await guide.getByRole("button", { name: "Dismiss" }).click();
  await expect(guide).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
  await expect(guide).toHaveCount(0);
});
