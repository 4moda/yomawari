import { describe, expect, it } from "vitest";
import { parseJsonl, SdeClient, SdeDownloadError } from "./sde.client";

const INDEX_URL = "https://sde.test/tranquility/latest/";
const BASE = "https://sde.test/tranquility/20261202T110648Z";
const TABLES = [
  "_sde",
  "mapSolarSystems",
  "mapStargates",
  "mapRegions",
  "mapConstellations",
  "groups",
  "types",
];

/** The index, cut down from the real one: each table has more formats than JSONL. */
function index(buildNumber = 3772124, tables = TABLES): string {
  const entries = tables.map((name): [string, unknown] => [
    name,
    { version: "abc", jsonl: { url: `${BASE}/${name}.jsonl`, recordSchemaUrl: `${BASE}/x.json` } },
  ]);
  return JSON.stringify({
    release: "20261202T110648Z",
    buildNumber,
    tables: Object.fromEntries(entries),
  });
}

const files: Record<string, string> = {
  [INDEX_URL]: index(),
  [`${BASE}/_sde.jsonl`]: `{"key":"sde","buildNumber":3772124,"releaseDate":"2026-12-02T11:06:48Z"}\n`,
  [`${BASE}/mapSolarSystems.jsonl`]: `{"solarSystemID":30000142}\n{"solarSystemID":30000144}\n`,
  [`${BASE}/mapStargates.jsonl`]: `{"stargateID":50001248}\n`,
  [`${BASE}/mapRegions.jsonl`]: `{"regionID":10000002}\n`,
  [`${BASE}/mapConstellations.jsonl`]: `{"constellationID":20000020}\n`,
  [`${BASE}/groups.jsonl`]: `{"groupID":25}\n`,
  [`${BASE}/types.jsonl`]: `{"typeID":587}\n`,
};

/** A fetch that serves the given files, answers 404 otherwise, and records each request. */
function fakeFetch(served: Record<string, string>) {
  const requests: { url: string; init: unknown }[] = [];
  const fetchFn = (url: string, init?: unknown) => {
    requests.push({ url, init });
    const body = served[url];
    return Promise.resolve(
      body === undefined
        ? new Response("", { status: 404, statusText: "Not Found" })
        : new Response(body),
    );
  };
  return { fetchFn: fetchFn as unknown as typeof fetch, requests }; // the client passes a URL string
}

describe("SdeClient", () => {
  it("downloads the seven tables named in the index", async () => {
    const { fetchFn, requests } = fakeFetch(files);

    const tables = await new SdeClient(fetchFn, INDEX_URL).fetchTables();

    expect(tables).toEqual({
      sde: { key: "sde", buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
      solarSystems: [{ solarSystemID: 30000142 }, { solarSystemID: 30000144 }],
      stargates: [{ stargateID: 50001248 }],
      regions: [{ regionID: 10000002 }],
      constellations: [{ constellationID: 20000020 }],
      groups: [{ groupID: 25 }],
      types: [{ typeID: 587 }],
    });
    expect(requests).toHaveLength(8);
    for (const { init } of requests) {
      const { headers, signal, ...rest } = init as Record<string, unknown>;
      expect(headers).toEqual({ "User-Agent": "yomawari" }); // nothing personal
      expect(signal).toBeInstanceOf(AbortSignal); // the timeout
      expect(rest).toEqual({});
    }
  });

  it("fails when the index and _sde give different builds", async () => {
    const { fetchFn } = fakeFetch({ ...files, [INDEX_URL]: index(3772125) });

    await expect(new SdeClient(fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      /The SDE index is build 3772125, but _sde is/,
    );
  });

  it.each([
    [0, ""],
    [2, `{"buildNumber":3772124}\n{"buildNumber":3772124}\n`],
  ])("fails when _sde has %i rows", async (_count, rows) => {
    const { fetchFn } = fakeFetch({ ...files, [`${BASE}/_sde.jsonl`]: rows });

    await expect(new SdeClient(fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      /The SDE index is build 3772124, but _sde is/,
    );
  });

  it("fails when the index lacks a table, or its JSONL", async () => {
    const { fetchFn } = fakeFetch({
      ...files,
      [INDEX_URL]: index(
        3772124,
        TABLES.filter((name) => name !== "mapConstellations"),
      ),
    });
    const withoutJsonl = JSON.parse(index()) as { tables: Record<string, object> };
    withoutJsonl.tables["mapRegions"] = { version: "abc" }; // a table offered in other formats only
    const other = fakeFetch({ ...files, [INDEX_URL]: JSON.stringify(withoutJsonl) });

    await expect(new SdeClient(fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      new SdeDownloadError("The SDE index has no JSONL table mapConstellations"),
    );
    await expect(new SdeClient(other.fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      new SdeDownloadError("The SDE index has no JSONL table mapRegions"),
    );
  });

  it("fails on an HTTP error", async () => {
    const { fetchFn } = fakeFetch(
      Object.fromEntries(Object.entries(files).filter(([url]) => !url.endsWith("Stargates.jsonl"))),
    );

    await expect(new SdeClient(fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      new SdeDownloadError(`GET ${BASE}/mapStargates.jsonl failed: 404 Not Found`),
    );
  });

  it("fails on an index without build number", async () => {
    const { fetchFn } = fakeFetch({ ...files, [INDEX_URL]: `{"tables":{}}` });

    await expect(new SdeClient(fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      /^The SDE index is invalid/,
    );
  });

  it("fails on an index that is not JSON", async () => {
    const { fetchFn } = fakeFetch({ ...files, [INDEX_URL]: "<html>" });

    await expect(new SdeClient(fetchFn, INDEX_URL).fetchTables()).rejects.toThrow(
      new SdeDownloadError("The SDE index is not JSON"),
    );
  });
});

describe("parseJsonl", () => {
  it("parses one value per line and skips blank lines", () => {
    expect(parseJsonl(`{"a":1}\n\n[2]\r\n`, "t")).toEqual([{ a: 1 }, [2]]);
  });

  it("names the bad line", () => {
    expect(() => parseJsonl(`{"a":1}\n{"a":`, "mapRegions")).toThrow(
      new SdeDownloadError("mapRegions line 2 is not JSON"),
    );
  });
});
