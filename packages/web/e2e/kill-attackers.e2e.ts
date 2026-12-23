import type { Page } from "@playwright/test";
import { expect, test } from "./support/browser.fixture";
import { ago, latestFile, observedAt, type FileParticipant } from "./support/recent-kills";
import { openSearch } from "./support/system-search";

// The attackers of the kills in the dock: a card under the mouse, pinned by a press. Jita's kills
// are by 17 enemies, by two friends and an enemy, by 14 friends, and by an NPC.

const JITA = 30000142;
/** The viewer's corporation. */
const FRIENDS = 98000001;
const ENEMIES = 98000002;

const CRUISER = [629, 26] as const;
/** "Osprey Navy Issue": a long name, which must not be cut in the list or the card. */
const LONG_NAME = [29340, 26] as const;
const FRIGATE = [587, 25] as const;
const BATTLESHIP = [639, 27] as const;
// As long as a name can be nearly: 37 letters are allowed.
const LONG_PILOT = "Wilhelmina Montgomery Worthington";
const people = (
  first: number,
  count: number,
  corporationId: number,
  [shipTypeId, shipGroupId]: readonly [number, number],
): FileParticipant[] =>
  Array.from({ length: count }, (_, i) => ({
    characterId: first + i,
    corporationId,
    allianceId: null,
    shipTypeId,
    shipGroupId,
  }));

async function openJita(page: Page) {
  await page.clock.setFixedTime(observedAt);
  const npc = {
    characterId: null,
    corporationId: 1000125,
    allianceId: null,
    shipTypeId: 587,
    shipGroupId: 25,
  };
  const kill = (
    id: number,
    seconds: number,
    victim: readonly FileParticipant[],
    attackers: readonly FileParticipant[],
  ) => ({
    id,
    sequence: id,
    systemId: JITA,
    occurredAt: ago(seconds),
    publishedAt: ago(seconds),
    addedAt: ago(seconds),
    totalValue: 410_000_000,
    victim: victim[0] ?? npc,
    attackers,
  });
  const latest = latestFile([], {
    extraKills: [
      kill(1, 60, people(501, 1, FRIENDS, BATTLESHIP), [
        ...people(601, 1, ENEMIES, LONG_NAME),
        ...people(602, 7, ENEMIES, CRUISER),
        ...people(621, 6, ENEMIES, FRIGATE),
        ...people(641, 2, ENEMIES, BATTLESHIP),
        ...people(661, 1, ENEMIES, [670, 29]),
      ]),
      kill(2, 120, people(502, 1, ENEMIES, CRUISER), [
        ...people(701, 2, FRIENDS, CRUISER),
        ...people(721, 1, ENEMIES, FRIGATE),
      ]),
      kill(3, 180, people(503, 1, ENEMIES, FRIGATE), people(801, 14, FRIENDS, CRUISER)),
      kill(4, 240, people(504, 1, ENEMIES, FRIGATE), [npc]),
    ],
  });
  latest.names["601"] = LONG_PILOT;
  await page.route("**/killmails/v1/latest.json", (route) => route.fulfill({ json: latest }));
  await page.goto("/");
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita 0/ }).click();
  const list = page.getByRole("region", { name: "Selected system" });
  await expect(list.getByRole("listitem")).toHaveCount(4);
  return {
    list,
    gang: list.getByRole("button", { name: /^Attackers \(17\)/ }),
    mixed: list.getByRole("button", { name: /^Attackers \(3\)/ }),
    card: page.getByRole("dialog", { name: "Attackers (17)" }),
    mixedCard: page.getByRole("dialog", { name: "Attackers (3)" }),
    close: page.getByRole("button", { name: "Close the attackers" }),
  };
}

test("the attackers' card opens under the mouse, and a press pins it (server mocked)", async ({
  page,
}) => {
  const { list, gang, mixed, card, mixedCard, close } = await openJita(page);
  const requests: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("https://images.evetech.net/")) requests.push(request.url());
  });
  await expect(list).toContainText("14 friends");
  await expect(list.getByRole("listitem").last()).toContainText("NPCs");

  // Under the mouse: above the button, inside the window, and gone when the mouse leaves.
  await gang.hover();
  await expect(card).toBeVisible();
  await expect(card.getByRole("listitem")).toHaveCount(8);
  await expect(card).toContainText("+9 more: Rifter ×6, Tempest ×2, Capsule ×1");
  for (const place of [card, page.getByRole("region", { name: "Recent reports" })]) {
    const ship = place.getByRole("listitem").getByText("Osprey Navy Issue", { exact: true });
    const cut = await ship.evaluate(({ parentElement: box }) =>
      box === null ? null : box.scrollWidth - box.clientWidth,
    );
    expect(cut).toBe(0);
  }
  // The card grows for a long name in a ship with a long name.
  const longName = card.getByText(LONG_PILOT, { exact: true });
  expect(await longName.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(close).toHaveCount(0);
  const above = await card.boundingBox();
  const field = await gang.boundingBox();
  if (above === null || field === null) throw new Error("the card is not drawn");
  expect(above.y).toBeGreaterThanOrEqual(0);
  expect(above.y + above.height).toBeLessThanOrEqual(field.y);
  expect(field.y - above.y - above.height).toBeLessThan(10);
  await page.mouse.move(0, 0);
  await expect(card).toBeHidden();

  // Pinned, it stays, and another kill's card does not take its place under the mouse.
  await gang.hover();
  await expect(card).toBeVisible();
  await gang.click();
  await page.mouse.move(0, 0);
  await expect(close).toBeVisible();
  await expect(page).toHaveScreenshot("kill-attackers.png");
  await mixed.hover();
  await page.waitForTimeout(400); // longer than the delay
  await expect(mixedCard).toBeHidden();
  await expect(card).toBeVisible();

  // It closes by another press, its button, and a press elsewhere.
  await gang.click();
  await expect(card).toBeHidden();
  await gang.click();
  await close.click();
  await expect(card).toBeHidden();
  await expect(gang).toBeFocused();
  await gang.click();
  await expect(card).toBeVisible();
  await list.getByRole("heading", { name: /Jita/ }).click();
  await expect(card).toBeHidden();

  // A press on another kill's attackers goes over to them: the enemy, and the number of friends.
  await gang.click();
  await mixed.click();
  await expect(card).toBeHidden();
  await expect(mixedCard.getByRole("listitem")).toHaveText([/^Rifter.*\[SOMEC\]$/]);
  await expect(mixedCard).toContainText("with 2 friends");
  expect(requests).toEqual([]);
});

test("the attackers' card works with keys (server mocked)", async ({ page }) => {
  const { gang, card, close } = await openJita(page);

  for (const key of ["Enter", "Space"]) {
    await gang.focus();
    await page.keyboard.press(key);
    await expect(card).toBeVisible();
    await page.keyboard.press("Tab"); // into the card, though it is not next in the page
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(gang).toBeFocused();
  }

  // Opened by the mouse while the focus was elsewhere, it still gives the focus to the button.
  await page.getByRole("button", { name: "Search systems" }).focus();
  await gang.hover();
  await expect(card).toBeVisible();
  await gang.click();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(gang).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a tap opens and closes the attackers' card (server mocked)", async ({ page }) => {
    const { gang, card, close } = await openJita(page);
    await gang.scrollIntoViewIfNeeded();

    await gang.tap();
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    if (box === null) throw new Error("the card is not drawn");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await expect(page).toHaveScreenshot("kill-attackers-phone.png");

    await close.tap();
    await expect(card).toBeHidden();
    await gang.tap();
    await expect(card).toBeVisible();
    await gang.tap();
    await expect(card).toBeHidden();
  });

  test("the card goes below the attackers at the window's top (server mocked)", async ({
    page,
  }) => {
    const { gang, card } = await openJita(page);
    await gang.evaluate((button) => {
      button.scrollIntoView({ block: "start" });
    });

    await gang.tap();

    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    const field = await gang.boundingBox();
    if (box === null || field === null) throw new Error("the card is not drawn");
    expect(box.y).toBeGreaterThanOrEqual(field.y + field.height);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  });
});
