import {
  GetItemCommand,
  PutItemCommand,
  DeleteItemCommand,
  type GetItemCommandOutput,
  type PutItemCommandOutput,
  type DeleteItemCommandOutput,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import { toOwnerId, type OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  createSettings,
  ALERT_JUMPS_DEFAULT,
  DEFAULT_THEME,
  REPORT_MINUTES_DEFAULT,
  type Settings,
} from "@yomawari/shared/domain/identity/settings.entity";
import {
  isOwnedDataExpired,
  ownedDataExpirySeconds,
} from "@yomawari/shared/domain/shared-kernel/owned-data-lifetime.value";
import type { SettingsRepository } from "../../../application/identity/settings-repository.port";

export interface SettingsDynamoClient {
  send(command: GetItemCommand): Promise<GetItemCommandOutput>;
  send(command: PutItemCommand): Promise<PutItemCommandOutput>;
  send(command: DeleteItemCommand): Promise<DeleteItemCommandOutput>;
}
export interface DynamoSettingsConfig {
  readonly phase: string;
  readonly tableName: string;
  readonly client: SettingsDynamoClient;
}
const FAILED = "Unable to read or write cloud settings.";
const bodySchema = z.object({
  intelChannels: z.array(z.string()),
  watchRange: z.number(),
  locale: z.string(),
  reportMinutes: z.number().default(REPORT_MINUTES_DEFAULT),
  alertJumps: z.number().default(ALERT_JUMPS_DEFAULT),
  alertSound: z.boolean().default(true),
  theme: z.string().default(DEFAULT_THEME),
});

/** Persistent owner-scoped preferences; a TTL of a year and no runtime or AWS client defaults. */
export class DynamoSettingsRepository implements SettingsRepository {
  private readonly table: string;
  private readonly client: SettingsDynamoClient;
  constructor(config: DynamoSettingsConfig) {
    if (
      (config.phase !== "dev" && config.phase !== "prd") ||
      config.tableName !== `eve-yomawari-${config.phase}-table`
    )
      throw new Error("A Phase-matched settings table is required.");
    this.table = config.tableName;
    this.client = config.client;
  }
  async get(ownerId: OwnerId): Promise<Settings | null> {
    try {
      const key = settingsKey(ownerId);
      const { Item: item } = await this.client.send(
        new GetItemCommand({ TableName: this.table, Key: key, ConsistentRead: true }),
      );
      if (!item || isOwnedDataExpired(item.ttl?.N, new Date())) return null;
      if (item.pk?.S !== key.pk?.S || item.sk?.S !== "SETTINGS") throw new Error(FAILED);
      const shape = Number(item.shape?.N);
      if (!Number.isSafeInteger(shape) || shape < 1) throw new Error(FAILED);
      if (shape !== 1) return null;
      if (item.body?.S === undefined) throw new Error(FAILED);
      const body = bodySchema.parse(JSON.parse(item.body.S));
      return createSettings({ ownerId, ...body });
    } catch {
      throw new Error(FAILED);
    }
  }
  async put(settings: Settings): Promise<void> {
    try {
      const key = settingsKey(settings.ownerId);
      const body = bodySchema.parse(settings);
      const validated = createSettings({ ownerId: settings.ownerId, ...body });
      const stored = {
        intelChannels: [...validated.intelChannels],
        watchRange: validated.watchRange,
        locale: validated.locale,
        reportMinutes: validated.reportMinutes,
        alertJumps: validated.alertJumps,
        alertSound: validated.alertSound,
        theme: validated.theme,
      };
      await this.client.send(
        new PutItemCommand({
          TableName: this.table,
          Item: {
            ...key,
            shape: { N: "1" },
            body: { S: JSON.stringify(stored) },
            ttl: { N: String(ownedDataExpirySeconds(new Date())) },
          },
          ConditionExpression: "attribute_not_exists(pk) OR #shape = :shape",
          ExpressionAttributeNames: { "#shape": "shape" },
          ExpressionAttributeValues: { ":shape": { N: "1" } },
        }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }
  async delete(ownerId: OwnerId): Promise<void> {
    try {
      await this.client.send(
        new DeleteItemCommand({ TableName: this.table, Key: settingsKey(ownerId) }),
      );
    } catch {
      throw new Error(FAILED);
    }
  }
}
export function settingsKey(ownerId: OwnerId): Record<string, AttributeValue> {
  if (typeof ownerId !== "string" || Buffer.byteLength(ownerId, "utf8") > 2039)
    throw new Error(FAILED);
  toOwnerId(ownerId);
  // Reject ill-formed UTF-16 rather than let replacement alias two different owners.
  if (Buffer.from(ownerId, "utf8").toString("utf8") !== ownerId) throw new Error(FAILED);
  return { pk: { S: `SETTINGS#${ownerId}` }, sk: { S: "SETTINGS" } };
}
