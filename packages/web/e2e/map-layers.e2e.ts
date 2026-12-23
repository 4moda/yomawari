import type { Locator, Page } from "@playwright/test";
import type { UniverseFile } from "@yomawari/shared/universe";
import { expect, mockEventStream, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

async function readUniverse(page: Page) {
  const response = await page.request.get("/data/universe.json");
  expect(response.ok()).toBe(true);
  return (await response.json()) as UniverseFile;
}

function mapped(universe: UniverseFile) {
  return universe.systems.filter(
    ({ securityBand, universeMap }) => universeMap !== null && securityBand !== "wormhole",
  );
}

type System = UniverseFile["systems"][number];
function expectedDots(universe: UniverseFile, bandOf: (system: System) => string) {
  const counts: Record<string, number> = {};
  for (const system of mapped(universe)) {
    const band = bandOf(system);
    counts[band] = (counts[band] ?? 0) + 1;
  }
  return counts;
}

async function expectDotBands(layer: Locator, counts: Record<string, number>) {
  await expect
    .poll(() =>
      layer.locator("[data-map-dot-band]").evaluateAll((paths) => {
        const totals: Record<string, number> = {};
        for (const path of paths) {
          const band = path.getAttribute("data-map-dot-band");
          if (band === null) continue;
          totals[band] =
            (totals[band] ?? 0) + ((path.getAttribute("d") ?? "").split("h0").length - 1);
        }
        return totals;
      }),
    )
    .toEqual(counts);
}

const securityBand = ({ securityBand }: System) => securityBand;

test("the universe map draws the logged-in user's Ansiblex jump bridges dashed (server mocked)", async ({
  page,
}) => {
  // Ikuchi has a stargate to Jita. Ahtulaima and Kisogo do not.
  const jita = 30000142;
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: {
        loginAvailable: true,
        eventStream: mockEventStream,
        session: {
          characterId: 91000001,
          characterName: "Some Pilot",
          scopes: [],
          createdAt: "2026-12-08T12:00:00.000Z",
          expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        },
      },
    }),
  );
  const origins = [30000125, 30000138, 30000141];
  const links = origins.map((from) => ({ from, to: jita, kind: "jumpBridge" }));
  await page.route(/\/jump-bridges(?:\/sync)?$/, (route) =>
    route.fulfill({ json: { bridges: links } }),
  );
  // The portrait would come from CCP's image server; a plain square keeps the screenshot stable.
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();

  // The gate and bridge layers remain singular and ordered; dot tiles do not affect their strokes.
  const layer = map.locator("g").first();
  const gates = layer.locator('[data-map-layer="stargates"]');
  const bridges = layer.locator('[data-map-layer="ansiblex"]');
  await expect(gates).toHaveCount(1);
  await expect(bridges).toHaveCount(1);
  await expect(bridges).toHaveClass(/jump-bridges/);
  const universe = await readUniverse(page);
  const locations = new Map(mapped(universe).map(({ id, universeMap }) => [id, universeMap]));
  const gateCount = universe.stargates.filter(
    ({ from, to }) => locations.has(from) && locations.has(to),
  ).length;
  const gatePath = await gates.getAttribute("d");
  expect(gatePath?.split("L")).toHaveLength(gateCount + 1);
  expect(
    await bridges.evaluate((path) => path.previousElementSibling?.getAttribute("data-map-layer")),
  ).toBe("stargates");
  const endpoint = locations.get(jita);
  if (endpoint == null) throw new Error("Jita is missing from the universe fixture");
  const curves = (await bridges.getAttribute("d"))?.split("M").slice(1);
  expect(curves).toHaveLength(origins.length);
  for (const [index, id] of origins.entries()) {
    const point = locations.get(id);
    if (point == null) throw new Error("Expected a mapped bridge endpoint");
    const start = `${String(point.x)} ${String(point.y)}`;
    const end = `${String(endpoint.x)} ${String(endpoint.y)}`;
    expect(gatePath?.includes(`M${start}L${end}`)).toBe(id === 30000138);
    const curve = curves?.[index] ?? "";
    expect(curve.startsWith(`${start}Q`)).toBe(true);
    expect(curve.endsWith(` ${end}`)).toBe(true);
    const [cx = NaN, cy = NaN] = curve
      .slice(start.length + 1)
      .split(" ")
      .map(Number);
    const dx = endpoint.x - point.x;
    const dy = endpoint.y - point.y;
    const height = Math.hypot(cx - (point.x + dx / 2), cy - (point.y + dy / 2)) / 2;
    expect(height).toBeCloseTo((dx * dx + dy * dy) / (8 * 620));
  }
  await expectDotBands(layer, expectedDots(universe, securityBand));
  const style = await bridges.evaluate((path) => {
    const { strokeDasharray, vectorEffect } = getComputedStyle(path);
    return { strokeDasharray, vectorEffect };
  });
  expect(style.vectorEffect).toBe("non-scaling-stroke");
  expect(style.strokeDasharray).not.toBe("none");

  // Zoom to Jita by the search: the dashed lines run from its dot to the three systems.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("Kisogo", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-jump-bridges.png", { fullPage: true });
});
