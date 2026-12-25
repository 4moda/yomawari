import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import type {
  KillmailFilesController,
  LatestKillmails,
  SystemKillmails,
} from "../presentation/activity/killmail-files.controller";
import { createHttpHandler, NoOriginRequirement } from "./http.handler";
import { mountKillmailFiles } from "./local-http.handler";
import { createKillmailFileRoutes } from "./killmail-files.routes";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

const latest: LatestKillmails = {
  v: 1,
  generatedAt: "2026-01-01T00:00:00Z",
  lastSequence: 0,
  coverage: {
    collectingSince: "2026-01-01T00:00:00Z",
    since: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    caughtUp: true,
    blockedUntil: null,
    gaps: [],
  },
  names: {},
  tickers: {},
  killmails: [],
};
const history: SystemKillmails = {
  v: 1,
  systemId: 42,
  updatedAt: latest.generatedAt,
  names: {},
  tickers: {},
  killmails: [],
};
const files: KillmailFilesController = {
  latestKillmails: () => latest,
  systemKillmails: (id) => (id === 42 ? history : null),
};

describe("killmail files", () => {
  const app = createHttpHandler([], {
    webOrigin: "http://localhost:5173",
    originRequirement: new NoOriginRequirement(),
  });
  mountKillmailFiles(
    app,
    files,
    {
      authenticate: ({ session }) =>
        Promise.resolve({
          characterId: session === "valid" ? toCharacterId(1) : null,
          clearSession: false,
        }),
    },
    false,
  );
  const cookie = { Cookie: "yomawari_session=valid" };

  it("declares the two file paths", () => {
    expect(createKillmailFileRoutes(files).map((route) => route.path)).toEqual([
      "/killmails/v1/latest.json",
      "/killmails/v1/systems/:systemId{[0-9]+}/history.json",
    ]);
  });
  it("matches the local operations and responses in openapi-files.yaml", () => {
    const spec = parseYaml(
      readFileSync(
        resolve(import.meta.dirname, "../../../../docs/cloud/openapi-files.yaml"),
        "utf8",
      ),
    ) as {
      paths: Record<string, { get: { responses: Record<string, { "x-cloud-only"?: boolean }> } }>;
    };
    const routes = createKillmailFileRoutes(files);
    expect(
      routes.map((route) => route.path.replace(/:([A-Za-z0-9_]+)(?:\{[^}]+\})?/g, "{$1}")).sort(),
    ).toEqual(Object.keys(spec.paths).sort());
    for (const route of routes) {
      const path = route.path.replace(/:([A-Za-z0-9_]+)(?:\{[^}]+\})?/g, "{$1}");
      const responses = spec.paths[path]?.get.responses ?? {};
      expect([...route.responses].sort()).toEqual(
        Object.entries(responses)
          .filter(([, value]) => !value["x-cloud-only"])
          .map(([code]) => Number(code))
          .sort(),
      );
    }
  });
  it("returns 404 before collection starts", async () => {
    const empty = createHttpHandler([], {
      webOrigin: "http://localhost:5173",
      originRequirement: new NoOriginRequirement(),
    });
    mountKillmailFiles(
      empty,
      { ...files, latestKillmails: () => null },
      {
        authenticate: () => Promise.resolve({ characterId: toCharacterId(1), clearSession: false }),
      },
      false,
    );
    expect((await empty.request("/killmails/v1/latest.json")).status).toBe(404);
  });
  it("requires a session before reading a file", async () => {
    expect((await app.request("/killmails/v1/latest.json")).status).toBe(401);
    expect((await app.request("/killmails/v1/systems/999/history.json")).status).toBe(401);
  });
  it("sends gzip latest with no caching", async () => {
    const response = await app.request("/killmails/v1/latest.json", { headers: cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-cache, no-store");
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(JSON.parse(gunzipSync(Buffer.from(await response.arrayBuffer())).toString())).toEqual(
      latest,
    );
  });
  it("returns history with a validator and 304, or 404 when absent", async () => {
    const url = "/killmails/v1/systems/42/history.json";
    const response = await app.request(url, { headers: cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("max-age=1200");
    expect(JSON.parse(gunzipSync(Buffer.from(await response.arrayBuffer())).toString())).toEqual(
      history,
    );
    const etag = response.headers.get("etag");
    expect(etag).not.toBeNull();
    expect(
      (await app.request(url, { headers: { ...cookie, "If-None-Match": etag ?? "" } })).status,
    ).toBe(304);
    expect(
      (await app.request("/killmails/v1/systems/999/history.json", { headers: cookie })).status,
    ).toBe(404);
  });
});
