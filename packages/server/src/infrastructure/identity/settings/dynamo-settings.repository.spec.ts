import {
  GetItemCommand,
  PutItemCommand,
  DeleteItemCommand,
  type DynamoDBClient,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { afterEach, beforeEach, describe, it, expect, expectTypeOf, vi } from "vitest";
import { createSettings, defaultSettings } from "@yomawari/shared/domain/identity/settings.entity";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { DynamoSettingsRepository, type SettingsDynamoClient } from "./dynamo-settings.repository";

const owner = toOwnerId("character:90000001");
const other = toOwnerId("character:90000002");
function setup() {
  const rows = new Map<string, Record<string, AttributeValue>>();
  const send = vi.fn(async (command: GetItemCommand | PutItemCommand | DeleteItemCommand) => {
    await Promise.resolve();
    if (command instanceof PutItemCommand) {
      const item = command.input.Item;
      if (!item?.pk?.S) throw new Error("Missing fake key");
      const old = rows.get(item.pk.S);
      if (old && old.shape?.N !== "1") throw new Error("private conditional failure");
      rows.set(item.pk.S, item);
      return { $metadata: {} };
    }
    const key = command.input.Key?.pk?.S ?? "";
    if (command instanceof GetItemCommand) return { $metadata: {}, Item: rows.get(key) };
    rows.delete(key);
    return { $metadata: {} };
  });
  const repo = new DynamoSettingsRepository({
    phase: "dev",
    tableName: "eve-yomawari-dev-table",
    client: { send },
  });
  return { repo, send, rows };
}
describe("DynamoSettingsRepository", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("accepts the SDK type without creating an AWS client", () => {
    expectTypeOf<DynamoDBClient>().toExtend<SettingsDynamoClient>();
  });
  it("round trips, replaces and deletes only the owner's settings with a TTL of a year", async () => {
    const { repo, send, rows } = setup();
    expect(await repo.get(owner)).toBeNull();
    const settings = createSettings({
      ...defaultSettings(owner),
      intelChannels: [" Intel "],
      alertSound: false,
      theme: "dark",
    });
    await repo.put(settings);
    await repo.put(defaultSettings(other));
    expect(await repo.get(owner)).toEqual(settings);
    const item = rows.get(`SETTINGS#${owner}`);
    expect(item).toEqual({
      pk: { S: `SETTINGS#${owner}` },
      sk: { S: "SETTINGS" },
      shape: { N: "1" },
      body: {
        S: JSON.stringify({
          intelChannels: ["Intel"],
          watchRange: 2,
          locale: "en",
          reportMinutes: 10,
          alertJumps: 5,
          alertSound: false,
          theme: "dark",
        }),
      },
      ttl: { N: String(Date.parse("2027-12-23T12:00:00Z") / 1000) },
    });
    const puts = send.mock.calls.map(([c]) => c).filter((c) => c instanceof PutItemCommand);
    expect(puts[0]?.input).toMatchObject({
      TableName: "eve-yomawari-dev-table",
      ConditionExpression: "attribute_not_exists(pk) OR #shape = :shape",
      ExpressionAttributeNames: { "#shape": "shape" },
      ExpressionAttributeValues: { ":shape": { N: "1" } },
    });
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: "eve-yomawari-dev-table",
      Key: { pk: { S: `SETTINGS#${owner}` }, sk: { S: "SETTINGS" } },
      ConsistentRead: true,
    });
    await repo.put(defaultSettings(owner));
    expect(await repo.get(owner)).toEqual(defaultSettings(owner));
    await repo.delete(owner);
    await repo.delete(owner);
    expect(await repo.get(owner)).toBeNull();
    expect(await repo.get(other)).toEqual(defaultSettings(other));
  });
  it("treats an expired item that DynamoDB has not deleted yet as unsaved", async () => {
    const { repo, rows } = setup();
    await repo.put(defaultSettings(owner));
    vi.setSystemTime(new Date("2027-12-23T12:00:00Z"));
    expect(rows.size).toBe(1);
    expect(await repo.get(owner)).toBeNull();
    await repo.put(defaultSettings(owner));
    expect(await repo.get(owner)).toEqual(defaultSettings(owner));
  });
  it("fills only legacy defaults, preserving older preferences", async () => {
    const { repo, rows } = setup();
    rows.set(`SETTINGS#${owner}`, {
      pk: { S: `SETTINGS#${owner}` },
      sk: { S: "SETTINGS" },
      shape: { N: "1" },
      body: { S: JSON.stringify({ intelChannels: ["Legacy"], watchRange: 7, locale: "en" }) },
    });
    expect(await repo.get(owner)).toEqual(
      createSettings({ ...defaultSettings(owner), intelChannels: ["Legacy"], watchRange: 7 }),
    );
  });
  it("treats unknown shapes as unsaved and refuses to overwrite them", async () => {
    const { repo, rows } = setup();
    rows.set(`SETTINGS#${owner}`, {
      pk: { S: `SETTINGS#${owner}` },
      sk: { S: "SETTINGS" },
      shape: { N: "2" },
      body: { S: "private future body" },
    });
    expect(await repo.get(owner)).toBeNull();
    await expect(repo.put(defaultSettings(owner))).rejects.toThrow(
      /^Unable to read or write cloud settings\.$/,
    );
    expect(rows.get(`SETTINGS#${owner}`)?.shape).toEqual({ N: "2" });
  });
  it.each([
    { body: { S: "private malformed JSON" } },
    { body: { S: JSON.stringify({ intelChannels: ["private"], watchRange: 99, locale: "en" }) } },
    { pk: { S: `SETTINGS#${other}` } },
    { sk: { S: "SESSION" } },
    { shape: { S: "private" } },
  ])("rejects malformed or cross-owner records without exposing values", async (bad) => {
    const { repo, rows } = setup();
    await repo.put(defaultSettings(owner));
    rows.set(`SETTINGS#${owner}`, { ...rows.get(`SETTINGS#${owner}`), ...bad });
    await expect(repo.get(owner)).rejects.toThrow(/^Unable to read or write cloud settings\.$/);
  });
  it("rejects invalid input before sending and redacts SDK failures for every operation", async () => {
    const { repo, send } = setup();
    await expect(repo.put({ ...defaultSettings(owner), watchRange: 99 })).rejects.toThrow(
      /^Unable to read or write cloud settings\.$/,
    );
    await expect(repo.get(toOwnerId("character:" + "x".repeat(2040)))).rejects.toThrow(
      /^Unable to read or write cloud settings\.$/,
    );
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValue(new Error("private preferences", { cause: owner }));
    for (const operation of [
      () => repo.get(owner),
      () => repo.put(defaultSettings(owner)),
      () => repo.delete(owner),
    ]) {
      const result = operation();
      await expect(result).rejects.toThrow(/^Unable to read or write cloud settings\.$/);
      await expect(result).rejects.not.toHaveProperty("cause");
    }
  });
  it("rejects a different Phase table", () => {
    const { send } = setup();
    expect(
      () =>
        new DynamoSettingsRepository({
          phase: "dev",
          tableName: "eve-yomawari-prd-table",
          client: { send },
        }),
    ).toThrow(/Phase-matched/);
    expect(send).not.toHaveBeenCalled();
  });
});
