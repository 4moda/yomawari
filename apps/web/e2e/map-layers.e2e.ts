import { expect, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

test("the universe map draws the logged-in user's Ansiblex jump bridges dashed (server mocked)", async ({
  page,
}) => {
  // Three bridges from Jita (the real ids): to Kisogo, Hirtamon and Ahtulaima.
  const jita = 30000142;
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: {
        loginAvailable: true,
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
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({
      json: {
        bridges: [
          { from: 30000125, to: jita, kind: "jumpBridge" },
          { from: 30000133, to: jita, kind: "jumpBridge" },
          { from: 30000141, to: jita, kind: "jumpBridge" },
        ],
      },
    }),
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

  // The bridges are one more path in the lines layer, right after the gates and dashed.
  const layer = map.locator("g").first();
  const bridges = layer.locator("path").nth(1);
  await expect(bridges).toHaveClass(/jump-bridges/);
  await expect(layer.locator("path")).toHaveCount(5);
  const d = (await bridges.getAttribute("d")) ?? "";
  expect(d.split("M").length - 1).toBe(3);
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
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  // Build realistic mocked sovereignty relations across null-sec regions from the real universe file.
  const universeResponse = await page.request.get("/data/universe.json");
  const universe = (await universeResponse.json()) as {
    regions: { id: number; name: string }[];
    systems: { id: number; regionId: number; securityBand: string }[];
  };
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
    .poll(() => banner.locator("img").evaluate((img: HTMLImageElement) => img.complete))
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
  // One path of gates + four sovereignty dot paths (unheld, neutral, friendly, hostile).
  await expect(layer.locator("path")).toHaveCount(5);
  await expect
    .poll(async () => {
      const counts = await layer
        .locator("path")
        .evaluateAll((paths) =>
          paths.map((p) => (p.getAttribute("d") ?? "").split("M").length - 1),
        );
      return counts.length === 5 && counts.every((count) => count > 100);
    })
    .toBe(true);
  expect(sovRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-sovereignty.png", { fullPage: true });

  // Switching back to Security restores the three security-band dot paths (4 total paths).
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("path")).toHaveCount(4);
});

test("the universe map switches dot colour mode to activity and back (server mocked)", async ({
  page,
}) => {
  // Build realistic mocked activity across regions from the real universe file:
  // busy trade/ratting hubs, hot border/low-sec skirmishes, and flashpoint warzones.
  const universeResponse = await page.request.get("/data/universe.json");
  const universe = (await universeResponse.json()) as {
    regions: { id: number; name: string }[];
    systems: { id: number; regionId: number; securityBand: string }[];
  };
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
  // One path of gates + four activity dot paths (quiet, busy, hot, flashpoint).
  await expect(layer.locator("path")).toHaveCount(5);
  await expect
    .poll(async () => {
      const counts = await layer
        .locator("path")
        .evaluateAll((paths) =>
          paths.map((p) => (p.getAttribute("d") ?? "").split("M").length - 1),
        );
      return counts.length === 5 && counts.every((count) => count > 50);
    })
    .toBe(true);
  expect(activityRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-activity.png", { fullPage: true });

  // Switching back to Security restores the three security-band dot paths (4 total paths).
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("path")).toHaveCount(4);
});

test("the universe map switches dot colour mode to threats and draws active gang rings (server mocked)", async ({
  page,
}) => {
  // Three realistic active gangs in different regions with decreasing confidence (fresh -> aged):
  // Tama (Black Rise), Amamake (Heimatar), and 1DQ1-A (Delve).
  const universeResponse = await page.request.get("/data/universe.json");
  const universe = (await universeResponse.json()) as {
    systems: { id: number; name: string }[];
  };
  const idByName = new Map(universe.systems.map((s) => [s.name, s.id]));
  const tama = idByName.get("Tama") ?? 30002813;
  const amamake = idByName.get("Amamake") ?? 30002537;
  const delveHub = idByName.get("1DQ1-A") ?? 30004759;

  let threatRequests = 0;
  await page.route("**/api/threats/gangs", (route) => {
    threatRequests += 1;
    return route.fulfill({
      json: {
        gangs: [
          {
            id: "gang-tama",
            memberCount: 8,
            memberIds: [1, 2, 3, 4, 5, 6, 7, 8],
            lastSystemId: tama,
            lastSystemName: "Tama",
            lastSeenAt: "2026-12-09T09:30:00.000Z",
            lastSource: "killmail",
            capabilities: ["interdictor", "cyno"],
            confidence: 0.95,
            sightings: [
              {
                systemId: tama,
                systemName: "Tama",
                observedAt: "2026-12-09T09:30:00.000Z",
                source: "killmail",
              },
            ],
          },
          {
            id: "gang-amamake",
            memberCount: 5,
            memberIds: [11, 12, 13, 14, 15],
            lastSystemId: amamake,
            lastSystemName: "Amamake",
            lastSeenAt: "2026-12-09T08:50:00.000Z",
            lastSource: "killmail",
            capabilities: ["blackOps"],
            confidence: 0.65,
            sightings: [
              {
                systemId: amamake,
                systemName: "Amamake",
                observedAt: "2026-12-09T08:50:00.000Z",
                source: "killmail",
              },
            ],
          },
          {
            id: "gang-delve",
            memberCount: 4,
            memberIds: [21, 22, 23, 24],
            lastSystemId: delveHub,
            lastSystemName: "1DQ1-A",
            lastSeenAt: "2026-12-09T08:15:00.000Z",
            lastSource: "intel",
            capabilities: ["heavyInterdictor"],
            confidence: 0.35,
            sightings: [
              {
                systemId: delveHub,
                systemName: "1DQ1-A",
                observedAt: "2026-12-09T08:15:00.000Z",
                source: "intel",
              },
            ],
          },
        ],
        observedAt: "2026-12-09T09:35:00.000Z",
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
  expect(threatRequests).toBe(0);

  await threatsButton.click();
  await expect(threatsButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  // One path of gates + one dimmed base dot path, plus three active gang danger rings.
  await expect(layer.locator("path")).toHaveCount(2);
  await expect(layer.locator("[class*=gang-ring]")).toHaveCount(3);
  await expect(layer.locator("[class*=gang-intel]")).toHaveCount(1);
  expect(threatRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-threats.png", { fullPage: true });

  // Switching back to Security removes gang markers and restores the 4 security paths.
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("[class*=gang-ring]")).toHaveCount(0);
  await expect(layer.locator("path")).toHaveCount(4);
});
