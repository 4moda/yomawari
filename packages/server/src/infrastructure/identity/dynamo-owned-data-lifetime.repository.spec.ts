import type { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { settingsKey } from "./settings/dynamo-settings.repository";
import { termsKey } from "./terms/dynamo-terms-acceptance.repository";
import {
  DynamoOwnedDataLifetime,
  type OwnedDataLifetimeConfig,
} from "./dynamo-owned-data-lifetime.repository";

const owner = toOwnerId("character:90000001");

function setup() {
  const send = vi.fn<(command: UpdateItemCommand) => Promise<{ $metadata: object }>>(() =>
    Promise.resolve({ $metadata: {} }),
  );
  const lifetime = new DynamoOwnedDataLifetime({
    tableName: "eve-yomawari-dev-table",
    keys: [settingsKey, termsKey],
    client: { send },
  });
  return { send, lifetime };
}

describe("DynamoOwnedDataLifetime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts the SDK type", () => {
    expectTypeOf<DynamoDBClient>().toExtend<OwnedDataLifetimeConfig["client"]>();
  });

  it("moves only the TTL of each existing, unexpired item of the owner", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
    const { send, lifetime } = setup();
    await lifetime.extend(owner);

    expect(send.mock.calls.map(([command]) => command.input.Key)).toEqual([
      { pk: { S: `SETTINGS#${owner}` }, sk: { S: "SETTINGS" } },
      { pk: { S: `TERMS#${owner}` }, sk: { S: "TERMS" } },
    ]);
    for (const [command] of send.mock.calls) {
      expect(command.input).toMatchObject({
        TableName: "eve-yomawari-dev-table",
        UpdateExpression: "SET #ttl = :ttl",
        ConditionExpression: "attribute_exists(pk) AND (attribute_not_exists(#ttl) OR #ttl > :now)",
        ExpressionAttributeValues: {
          ":ttl": { N: String(Date.parse("2027-12-23T12:00:00Z") / 1000) },
          ":now": { N: String(Date.parse("2026-12-23T12:00:00Z") / 1000) },
        },
      });
    }
  });

  it("ignores missing items, and hides what the SDK says of a failure", async () => {
    const { send, lifetime } = setup();
    const missing = new Error("private");
    missing.name = "ConditionalCheckFailedException";
    send.mockRejectedValue(missing);
    await expect(lifetime.extend(owner)).resolves.toBeUndefined();
    send.mockRejectedValue(new Error("private"));
    await expect(lifetime.extend(owner)).rejects.toThrow(
      "Unable to extend the owner's cloud data.",
    );
  });
});
