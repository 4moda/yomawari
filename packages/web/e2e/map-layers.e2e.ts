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

test("the universe map switches dot colour mode to sovereignty and back (server mocked)", async ({
  page,
}) => {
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
  await page.route(/\/jump-bridges(?:\/sync)?$/, (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  // Build realistic mocked sovereignty relations across null-sec regions from the real universe file.
  const universe = await readUniverse(page);
  const relationByRegion = new Map<string, "friendly" | "hostile" | "neutral">([
    ["Delve", "friendly"],
    ["Querious", "friendly"],
    ["Period Basis", "friendly"],
    ["Fountain", "friendly"],
    ["Malpais", "hostile"],
    ["Oasa", "hostile"],
    ["Cobalt Edge", "hostile"],
    ["Etherium Reach", "hostile"],
    ["Insmother", "hostile"],
    ["Detorid", "hostile"],
    ["Providence", "neutral"],
    ["Catch", "neutral"],
    ["Pure Blind", "neutral"],
    ["Fade", "neutral"],
    ["Deklein", "neutral"],
    ["Branch", "neutral"],
    ["Tribute", "neutral"],
    ["Vale of the Silent", "neutral"],
    ["Tenerifis", "neutral"],
    ["Feythabolis", "neutral"],
    ["Paragon Soul", "neutral"],
  ]);
  const regionRelation = new Map<number, "friendly" | "hostile" | "neutral">();
  for (const region of universe.regions) {
    const relation = relationByRegion.get(region.name);
    if (relation !== undefined) regionRelation.set(region.id, relation);
  }
  const sovSystems = universe.systems.flatMap((system) => {
    if (system.securityBand !== "null") return [];
    const relation = regionRelation.get(system.regionId);
    return relation === undefined
      ? []
      : [
          {
            systemId: system.id,
            allianceId:
              relation === "friendly" ? 99000001 : relation === "hostile" ? 99000002 : null,
            corporationId: null,
            factionId: null,
          },
        ];
  });

  await page.route("**/api/v1/characters/*/contact-lists", (route) =>
    route.fulfill({
      json: {
        contactLists: [
          {
            source: "character",
            entries: [
              { targetKind: "alliance", targetId: 99000001, standing: 10 },
              { targetKind: "alliance", targetId: 99000002, standing: -10 },
            ],
          },
        ],
      },
    }),
  );
  let sovRequests = 0;
  await page.route("**/api/v1/sovereignties", (route) => {
    sovRequests += 1;
    return route.fulfill({ json: { sovereignties: sovSystems } });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const banner = page.getByRole("banner");
  await expect
    .poll(() =>
      banner.locator('img[src*="/portrait"]').evaluate((img: HTMLImageElement) => img.complete),
    )
    .toBe(true);

  const securityButton = page.getByRole("button", { name: "Security" });
  const sovereigntyButton = page.getByRole("button", { name: "Sovereignty" });
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(sovereigntyButton).toHaveAttribute("aria-pressed", "false");
  expect(sovRequests).toBe(0);

  await sovereigntyButton.click();
  await expect(sovereigntyButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  const sovereigntyBands = expectedDots(universe, ({ securityBand, regionId }) =>
    securityBand === "null" ? (regionRelation.get(regionId) ?? "unheld") : "unheld",
  );
  await expectDotBands(layer, sovereigntyBands);
  expect(sovRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-sovereignty.png", { fullPage: true });

  // Switching back restores every dot to its original security band.
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expectDotBands(layer, expectedDots(universe, securityBand));
});

test("the universe map switches dot colour mode to activity and back (server mocked)", async ({
  page,
}) => {
  // Build realistic mocked activity across regions from the real universe file:
  // busy trade/ratting hubs, hot border/low-sec skirmishes, and flashpoint warzones.
  const universe = await readUniverse(page);
  const regionNameById = new Map(universe.regions.map((r) => [r.id, r.name]));
  const busyRegions = new Set(["The Forge", "Domain", "Sinq Laison", "Heimatar", "Delve"]);
  const hotRegions = new Set(["Black Rise", "The Bleak Lands", "Metropolis", "Catch"]);
  const flashpointRegions = new Set(["Placid", "Syndicate", "Providence", "Fountain"]);

  const activityObservedAt = "2026-12-09T09:00:00.000Z";
  const activitySystems = universe.systems.flatMap((system) => {
    if (system.securityBand === "wormhole") return [];
    const region = regionNameById.get(system.regionId);
    if (region === undefined) return [];
    if (flashpointRegions.has(region) && system.id % 3 === 0) {
      return [
        {
          systemId: system.id,
          shipJumps: 90,
          shipKills: 4,
          podKills: 2,
          npcKills: 10,
          observedAt: activityObservedAt,
        },
      ];
    }
    if (hotRegions.has(region) && system.id % 2 === 0) {
      return [
        {
          systemId: system.id,
          shipJumps: 45,
          shipKills: 2,
          podKills: 0,
          npcKills: 5,
          observedAt: activityObservedAt,
        },
      ];
    }
    if (busyRegions.has(region)) {
      return [
        {
          systemId: system.id,
          shipJumps: 80,
          shipKills: 0,
          podKills: 0,
          npcKills: 40,
          observedAt: activityObservedAt,
        },
      ];
    }
    return [];
  });

  let activityRequests = 0;
  await page.route("**/api/v1/system-activities", (route) => {
    activityRequests += 1;
    return route.fulfill({
      json: { systemActivities: activitySystems },
    });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();

  const securityButton = page.getByRole("button", { name: "Security" });
  const activityButton = page.getByRole("button", { name: "Activity" });
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(activityButton).toHaveAttribute("aria-pressed", "false");
  expect(activityRequests).toBe(0);

  await activityButton.click();
  await expect(activityButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  const byActivity = new Map(activitySystems.map((entry) => [entry.systemId, entry]));
  const activityBands = expectedDots(universe, ({ id }) => {
    const activity = byActivity.get(id);
    if (activity === undefined) return "quiet";
    const pvp = activity.shipKills + activity.podKills;
    return pvp >= 5 ? "flashpoint" : pvp > 0 ? "hot" : "busy";
  });
  await expectDotBands(layer, activityBands);
  expect(activityRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-activity.png", { fullPage: true });

  // Switching back restores every dot to its original security band.
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expectDotBands(layer, expectedDots(universe, securityBand));
});

test("the universe map switches dot colour mode to threats and draws active gang rings from published kills", async ({
  page,
}) => {
  // Three realistic active gangs in different regions with decreasing confidence (fresh -> aged):
  // Tama (Black Rise), Amamake (Heimatar), and 1DQ1-A (Delve).
  const universe = await readUniverse(page);
  const idByName = new Map(universe.systems.map((s) => [s.name, s.id]));
  const tama = idByName.get("Tama") ?? 30002813;
  const amamake = idByName.get("Amamake") ?? 30002537;
  const delveHub = idByName.get("1DQ1-A") ?? 30004759;

  let killRequests = 0;
  const now = Date.parse("2026-12-09T10:00:00.000Z");
  await page.clock.setFixedTime(now);
  const player = (characterId: number, shipGroupId: number) => ({
    characterId,
    corporationId: 1000,
    allianceId: null,
    shipTypeId: shipGroupId,
    shipGroupId,
  });
  const kill = (
    id: number,
    systemId: number,
    ageMinutes: number,
    count: number,
    group: number,
  ) => ({
    id,
    sequence: id,
    systemId,
    occurredAt: new Date(now - ageMinutes * 60_000).toISOString(),
    totalValue: 0,
    victim: player(100 + id, 25),
    attackers: Array.from({ length: count }, (_, i) => player(id * 100 + i + 1, group)),
  });
  await page.route("**/killmails/v1/latest.json", (route) => {
    killRequests += 1;
    return route.fulfill({
      json: {
        v: 1,
        generatedAt: new Date(now).toISOString(),
        lastSequence: 3,
        names: {},
        tickers: {},
        coverage: {
          since: new Date(now - 7200000).toISOString(),
          collectingSince: new Date(now - 7200000).toISOString(),
          caughtUp: true,
          gaps: [],
        },
        killmails: [
          kill(1, tama, 6, 8, 541),
          kill(2, amamake, 42, 5, 898),
          kill(3, delveHub, 78, 4, 894),
        ],
      },
    });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();

  const securityButton = page.getByRole("button", { name: "Security" });
  const threatsButton = page.getByRole("button", { name: "Threats" });
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(threatsButton).toHaveAttribute("aria-pressed", "false");

  await threatsButton.click();
  await expect(threatsButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  // Every dot is in the dimmed base band, with three additional active gang danger rings.
  await expectDotBands(
    layer,
    expectedDots(universe, () => "muted"),
  );
  await expect(layer.locator("[class*=gang-ring]")).toHaveCount(3);

  expect(killRequests).toBeGreaterThan(0);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-threats.png", { fullPage: true });

  // Switching back to Security removes gang markers and restores the security bands.
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("[class*=gang-ring]")).toHaveCount(0);
  await expectDotBands(layer, expectedDots(universe, securityBand));
});
