import {
  GetItemCommand,
  UpdateItemCommand,
  DeleteItemCommand,
  type GetItemCommandOutput,
  type UpdateItemCommandOutput,
  type DeleteItemCommandOutput,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import {
  createSession,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  SessionRepository,
  VersionedSession,
  ConditionalPutResult,
} from "../../../application/identity/session-repository.port";
import type { RefreshTokenProtector } from "../../../application/identity/refresh-token-protector.port";

export interface SessionDynamoClient {
  send(command: GetItemCommand): Promise<GetItemCommandOutput>;
  send(command: UpdateItemCommand): Promise<UpdateItemCommandOutput>;
  send(command: DeleteItemCommand): Promise<DeleteItemCommandOutput>;
}
export interface DynamoSessionConfig {
  readonly phase: string;
  readonly tableName: string;
  readonly client: SessionDynamoClient;
  readonly protector: RefreshTokenProtector;
}
const FAILED = "Unable to read or write the cloud session.";
const bodySchema = z.object({
  characterId: z.number(),
  characterName: z.string(),
  refreshToken: z.string().nullable(),
  scopes: z.array(z.string()),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
const names = { "#shape": "shape", "#body": "body", "#ttl": "ttl", "#version": "version" };
/** Single-Phase, point-key storage. TTL is cleanup only; domain checks remain authoritative. */
export class DynamoSessionRepository implements SessionRepository {
  private readonly table: string;
  private readonly client: SessionDynamoClient;
  private readonly protector: RefreshTokenProtector;
  constructor(config: DynamoSessionConfig) {
    if (
      (config.phase !== "dev" && config.phase !== "prd") ||
      config.tableName !== `eve-yomawari-${config.phase}-table`
    )
      throw new Error("A Phase-matched session table is required.");
    this.table = config.tableName;
    this.client = config.client;
    this.protector = config.protector;
  }
  async get(id: SessionId): Promise<Session | null> {
    return (await this.getVersioned(id))?.session ?? null;
  }
  async getVersioned(id: SessionId): Promise<VersionedSession | null> {
    try {
      const key = sessionKey(id);
      const { Item: item } = await this.client.send(
        new GetItemCommand({ TableName: this.table, Key: key, ConsistentRead: true }),
      );
      if (!item) return null;
      if (item.pk?.S !== key.pk?.S || item.sk?.S !== "SESSION") throw new Error(FAILED);
      const shape = numeric(item.shape);
      const version = numeric(item.version);
      if (shape !== 1) return null;
      const raw = item.body?.S;
      if (raw === undefined) throw new Error(FAILED);
      const body = bodySchema.parse(JSON.parse(raw));
      const ttl = numeric(item.ttl);
      if (ttl !== Math.ceil(new Date(body.expiresAt).getTime() / 1000)) throw new Error(FAILED);
      let refreshToken: string | null = null;
      if (body.refreshToken !== null) {
        if (body.refreshToken === "") throw new Error(FAILED);
        refreshToken = await this.protector.unprotect(body.refreshToken);
        if (typeof refreshToken !== "string" || refreshToken === "") throw new Error(FAILED);
      }
      return {
        session: createSession({
          ...body,
          id,
          refreshToken,
          characterId: toCharacterId(body.characterId),
          createdAt: new Date(body.createdAt),
          expiresAt: new Date(body.expiresAt),
        }),
        version,
      };
    } catch {
      throw new Error(FAILED);
    }
  }
  async put(session: Session): Promise<void> {
    try {
      await this.update(session);
    } catch {
      throw new Error(FAILED);
    }
  }
  async putIfVersion(session: Session, expectedVersion: number): Promise<ConditionalPutResult> {
    if (
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1 ||
      expectedVersion >= Number.MAX_SAFE_INTEGER
    )
      return { kind: "conflict" };
    try {
      await this.update(session, expectedVersion);
      return { kind: "updated", version: expectedVersion + 1 };
    } catch (error) {
      if (error instanceof ConditionalConflict) return { kind: "conflict" };
      // eslint-disable-next-line preserve-caught-error -- Redact provider and token data.
      throw new Error(FAILED);
    }
  }
  async delete(id: SessionId): Promise<void> {
    try {
      await this.client.send(new DeleteItemCommand({ TableName: this.table, Key: sessionKey(id) }));
    } catch {
      throw new Error(FAILED);
    }
  }
  private async update(session: Session, expected?: number): Promise<void> {
    // Protection failures cannot be mistaken for DynamoDB conditional failures.
    const validated = createSession(session);
    const token =
      validated.refreshToken === null ? null : await this.protector.protect(validated.refreshToken);
    if (validated.refreshToken !== null && (typeof token !== "string" || token === ""))
      throw new Error(FAILED);
    const body = JSON.stringify({
      characterId: validated.characterId,
      characterName: validated.characterName,
      refreshToken: token,
      scopes: validated.scopes,
      createdAt: validated.createdAt.toISOString(),
      expiresAt: validated.expiresAt.toISOString(),
    });
    const values: Record<string, AttributeValue> = {
      ":shape": { N: "1" },
      ":body": { S: body },
      ":ttl": { N: String(Math.ceil(validated.expiresAt.getTime() / 1000)) },
      ":zero": { N: "0" },
      ":one": { N: "1" },
      ":max": { N: String(Number.MAX_SAFE_INTEGER) },
    };
    if (expected !== undefined) values[":expected"] = { N: String(expected) };
    const condition =
      expected === undefined
        ? "attribute_not_exists(pk) OR (#shape = :shape AND #version >= :one AND #version < :max)"
        : "attribute_exists(pk) AND #shape = :shape AND #version = :expected AND #version < :max";
    try {
      await this.client.send(
        new UpdateItemCommand({
          TableName: this.table,
          Key: sessionKey(validated.id),
          UpdateExpression:
            "SET #shape = :shape, #body = :body, #ttl = :ttl, #version = if_not_exists(#version, :zero) + :one",
          ConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        }),
      );
    } catch (error) {
      if (
        expected !== undefined &&
        error instanceof Error &&
        error.name === "ConditionalCheckFailedException"
      )
        throw new ConditionalConflict();
      // eslint-disable-next-line preserve-caught-error -- Redact provider diagnostics.
      throw new Error(FAILED);
    }
  }
}
class ConditionalConflict extends Error {}
function sessionKey(id: SessionId): Record<string, AttributeValue> {
  if (typeof id !== "string" || id === "" || Buffer.byteLength(id, "utf8") > 2040)
    throw new Error(FAILED);
  return { pk: { S: `SESSION#${id}` }, sk: { S: "SESSION" } };
}
function numeric(value: AttributeValue | undefined): number {
  const number = Number(value?.N);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(FAILED);
  return number;
}
