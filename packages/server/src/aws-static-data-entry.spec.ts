import { GetObjectCommand, PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStaticDataLambdaHandler } from "./aws-static-data-entry";

const env = { YOMAWARI_PHASE: "dev", AWS_REGION: "ap-northeast-1" };
const invokedFunctionArn =
  "arn:aws:lambda:ap-northeast-1:123456789012:function:eve-yomawari-dev-static-data:live";
const DATA = "yomawari/dev/data/";

/** An S3 stand-in that, without ListBucket, answers 403 for a missing object. */
function fixture() {
  const objects = new Map<string, string>();
  const puts: string[] = [];
  const send = async (command: GetObjectCommand | PutObjectCommand) => {
    await Promise.resolve();
    const key = command.input.Key ?? "";
    expect(command.input.ExpectedBucketOwner).toBe("123456789012");
    if (command instanceof PutObjectCommand) {
      objects.set(key, command.input.Body as string);
      puts.push(key);
      return { $metadata: {} };
    }
    const text = objects.get(key);
    if (text === undefined)
      throw new S3ServiceException({
        name: "AccessDenied",
        $fault: "client",
        message: "denied",
        $metadata: { httpStatusCode: 403 },
      });
    return { $metadata: {}, Body: { transformToWebStream: () => new Blob([text]).stream() } };
  };
  const createClient = vi.fn(() => ({ send }));
  const handler = createStaticDataLambdaHandler(env, createClient);
  return {
    objects,
    puts,
    createClient,
    handler,
    run: (job: unknown) => handler({ job, schedulerExecutionId: "run-1" }, { invokedFunctionArn }),
  };
}

/** Answers each request by the end of its URL. */
function upstream(answers: Readonly<Record<string, string>>) {
  vi.stubGlobal("fetch", (url: string) => {
    const key = Object.keys(answers).find((end) => url.endsWith(end));
    if (key === undefined) throw new Error(`Unexpected request: ${url}`);
    return Promise.resolve(new Response(answers[key]));
  });
}

function sde(shipName = "Rifter") {
  const name = (en: string) => ({ en });
  const system = (id: number, x: number) => ({
    solarSystemID: id,
    regionID: 10000002,
    constellationID: 20000020,
    name: name(`System ${String(id)}`),
    securityStatus: 0.9,
    position: { x, y: 0, z: 0 },
    position2D: { x, y: x },
  });
  const gate = (stargateID: number, solarSystemID: number, to: number) => ({
    stargateID,
    solarSystemID,
    destination: { solarSystemID: to },
  });
  const tables: Record<string, object[]> = {
    _sde: [{ buildNumber: 7, releaseDate: "2026-12-11T11:07:25Z" }],
    mapSolarSystems: [system(30000142, 1), system(30000144, 2)],
    mapStargates: [gate(1, 30000142, 30000144), gate(2, 30000144, 30000142)],
    mapRegions: [{ regionID: 10000002, name: name("The Forge") }],
    mapConstellations: [{ constellationID: 20000020, regionID: 10000002, name: name("Kimotoro") }],
    groups: [{ groupID: 25, categoryID: 6 }],
    types: [{ typeID: 587, groupID: 25, name: name(shipName), published: true }],
  };
  const url = (table: string) => ({ jsonl: { url: `https://sde.test/${table}.jsonl` } });
  return {
    "/latest/": JSON.stringify({
      buildNumber: 7,
      tables: Object.fromEntries(Object.keys(tables).map((table) => [table, url(table)])),
    }),
    ...Object.fromEntries(
      Object.entries(tables).map(([table, rows]) => [
        `/${table}.jsonl`,
        rows.map((row) => JSON.stringify(row)).join("\n"),
      ]),
    ),
  };
}

const sovereignty = (systemIds: readonly number[]) => ({
  "/sovereignty/systems": JSON.stringify({
    solar_systems: [
      ...systemIds.map((solar_system_id) => ({
        solar_system_id,
        claim: { alliance: { alliance_id: 99000001, corporation_id: 98000001 } },
      })),
      { solar_system_id: 30000142, claim: { unclaimed: true } },
    ],
  }),
});
const activity = (systems: number) => ({
  "/system_jumps/": JSON.stringify(
    Array.from({ length: systems }, (_, i) => ({ system_id: 30000142 + i, ship_jumps: 1 })),
  ),
  "/system_kills/": "[]",
});

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("static-data Lambda", () => {
  it("makes both SDE files, and writes nothing when nothing changed", async () => {
    upstream(sde());
    const f = fixture();
    expect(await f.run("sde")).toEqual({ written: ["universe.json", "ships.json"] });
    expect(JSON.parse(f.objects.get(`${DATA}universe.json`) ?? "")).toMatchObject({
      formatVersion: 2,
      stargates: [{ from: 30000142, to: 30000144 }],
    });
    expect(await f.run("sde")).toEqual({ written: [] });
    expect(f.puts).toEqual([`${DATA}universe.json`, `${DATA}ships.json`]);
    expect(console.info).toHaveBeenCalledWith({
      event: "static_data",
      schedulerExecutionId: "run-1",
      job: "sde",
      written: [],
      durationMs: expect.any(Number) as unknown,
    });
  });

  it("writes neither SDE file when one cannot be made", async () => {
    upstream(sde(""));
    const f = fixture();
    await expect(f.run("sde")).rejects.toThrow("typeID 587");
    expect(console.error).toHaveBeenCalledWith({
      event: "static_data_failed",
      schedulerExecutionId: "run-1",
      job: "sde",
      stage: "collect",
      durationMs: expect.any(Number) as unknown,
    });
    expect(f.puts).toEqual([]);
  });

  it("writes the held systems by id, and keeps the old file when a tenth is gone", async () => {
    const f = fixture();
    const ids = Array.from({ length: 10 }, (_, i) => 30004759 - i);
    upstream(sovereignty(ids));
    await f.run("sovereignty");
    const file = JSON.parse(f.objects.get(`${DATA}sovereignty.json`) ?? "") as {
      formatVersion: number;
      sovereignties: { systemId: number }[];
    };
    expect(file.formatVersion).toBe(1);
    expect(file.sovereignties.map(({ systemId }) => systemId)).toEqual(ids.toReversed());

    upstream(sovereignty(ids.slice(1)));
    await expect(f.run("sovereignty")).rejects.toThrow("(10 to 9)");
    upstream(sovereignty([...ids, 30004759]));
    await expect(f.run("sovereignty")).rejects.toThrow();
    expect(f.puts).toHaveLength(1);
  });

  it("lets activity shrink, but not to nothing", async () => {
    const f = fixture();
    upstream(activity(10));
    await f.run("activity");
    upstream(activity(1));
    expect(await f.run("activity")).toEqual({ written: ["activity.json"] });
    upstream(activity(0));
    await expect(f.run("activity")).rejects.toThrow("activity.json would be empty");
    expect(console.error).toHaveBeenCalledWith({
      event: "static_data_failed",
      schedulerExecutionId: "run-1",
      job: "activity",
      stage: "publish",
      durationMs: expect.any(Number) as unknown,
    });
  });

  it.each([undefined, "", "other", "constructor", 1])(
    "refuses the job %j before it makes a client",
    async (job) => {
      const f = fixture();
      await expect(f.run(job)).rejects.toThrow("Unknown static-data job.");
      expect(f.createClient).not.toHaveBeenCalled();
    },
  );

  it("refuses another Phase, version or configuration", async () => {
    const f = fixture();
    for (const arn of [
      invokedFunctionArn.replace("-dev-", "-prd-"),
      invokedFunctionArn.replace(":live", ""),
    ])
      await expect(f.handler({ job: "sde" }, { invokedFunctionArn: arn })).rejects.toThrow("live");
    await expect(
      createStaticDataLambdaHandler({})({ job: "sde" }, { invokedFunctionArn }),
    ).rejects.toThrow("configuration");
    expect(f.createClient).not.toHaveBeenCalled();
  });
});
