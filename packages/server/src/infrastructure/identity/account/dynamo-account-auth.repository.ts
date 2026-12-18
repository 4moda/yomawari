import {
  DeleteItemCommand,
  GetItemCommand,
  TransactWriteItemsCommand,
  TransactionCanceledException,
  type AttributeValue,
  type DeleteItemCommandOutput,
  type TransactWriteItem,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import { toAccountId, type AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type {
  AccountSessionBinding,
  AccountSessionReader,
  AddCharacterCommitResult,
  AddCharacterCommitter,
  AddCharacterIntent,
  AddCharacterIntentStore,
} from "../../../application/identity/add-character-intent.port";
import type { SsoLogin } from "../../../application/identity/eve-sso.port";
import type { RefreshTokenProtector } from "../../../application/identity/refresh-token-protector.port";
import {
  dynamoAccountKey,
  DynamoAccountRepository,
  type AccountDynamoClient,
} from "./dynamo-account.repository";

type Item = Record<string, AttributeValue>;
const FAILED = "Unable to read or store cloud account authorization.";
const ABSENT = "attribute_not_exists(pk)";
const expiry = z.number().int();
const text = z.string().min(1);
const ssoValue = text.max(128);

type AccountAuthDynamoClient = AccountDynamoClient & {
  send(command: DeleteItemCommand): Promise<DeleteItemCommandOutput>;
};

interface Config {
  readonly phase: string;
  readonly tableName: string;
  readonly client: AccountAuthDynamoClient;
}

function key(pk: string, sk: string): Item {
  return { pk: { S: pk }, sk: { S: sk } };
}

function sessionKey(id: SessionId): Item {
  return key(`SESSION#${id}`, "ACCOUNT#SESSION");
}

function intentKey(state: string): Item {
  return key(`SSO#ADD#${state}`, "INTENT");
}

function expires(end: number): Item {
  // TTL can delete hours later; exact milliseconds always govern authorization.
  return { expiresAtMs: { N: String(end) }, ttl: { N: String(Math.ceil(end / 1000)) } };
}

export class DynamoAccountAuthRepository
  implements AccountSessionReader, AddCharacterIntentStore, AddCharacterCommitter
{
  private readonly accounts: DynamoAccountRepository;

  constructor(
    private readonly config: Config,
    private readonly protector: Pick<RefreshTokenProtector, "protect">,
    private readonly nowMs: () => number = Date.now,
  ) {
    this.accounts = new DynamoAccountRepository(config);
  }

  async register(binding: AccountSessionBinding, expiresAtMs: number): Promise<boolean> {
    return this.sanitized(async () => {
      const end = expiry.parse(expiresAtMs);
      if (end <= this.nowMs()) return false;
      return this.transaction([
        {
          ConditionCheck: {
            TableName: this.config.tableName,
            Key: dynamoAccountKey(binding.accountId),
            ConditionExpression: "#shape = :shape",
            ExpressionAttributeNames: { "#shape": "shape" },
            ExpressionAttributeValues: { ":shape": { N: "1" } },
          },
        },
        this.put({
          ...sessionKey(binding.sessionId),
          accountId: { S: binding.accountId },
          ...expires(end),
        }),
      ]);
    });
  }

  async revoke(sessionId: SessionId): Promise<void> {
    await this.sanitized(async () => {
      // Pending intents cannot be used without this session. TTL cleans their rows.
      await this.config.client.send(
        new DeleteItemCommand({
          TableName: this.config.tableName,
          Key: sessionKey(sessionId),
        }),
      );
    });
  }

  async accountOf(sessionId: SessionId): Promise<AccountId | null> {
    return this.sanitized(async () => {
      const item = await this.read(sessionKey(sessionId));
      if (!item || this.readExpiry(item) <= this.nowMs()) return null;
      return toAccountId(text.parse(item.accountId?.S));
    });
  }

  async insert(intent: AddCharacterIntent): Promise<boolean> {
    return this.sanitized(async () => {
      const now = this.nowMs();
      const end = expiry.parse(intent.expiresAtMs);
      if (end <= now) return false;
      return this.transaction([
        this.liveSession(intent, now),
        this.put({
          ...intentKey(ssoValue.parse(intent.state)),
          accountId: { S: intent.accountId },
          sessionId: { S: intent.sessionId },
          codeVerifier: { S: ssoValue.parse(intent.codeVerifier) },
          ...expires(end),
        }),
      ]);
    });
  }

  async consume(
    state: string,
    binding: AccountSessionBinding,
    nowMs: number,
  ): Promise<AddCharacterIntent | null> {
    return this.sanitized(async () => {
      const rowKey = intentKey(ssoValue.parse(state));
      const item = await this.read(rowKey);
      const now = Math.max(this.nowMs(), nowMs);
      if (
        !item ||
        item.accountId?.S !== binding.accountId ||
        item.sessionId?.S !== binding.sessionId ||
        this.readExpiry(item) <= now
      )
        return null;
      const expiresAtMs = this.readExpiry(item);
      const codeVerifier = ssoValue.parse(item.codeVerifier?.S);
      const consumed = await this.transaction([
        this.liveSession(binding, now),
        {
          Delete: {
            TableName: this.config.tableName,
            Key: rowKey,
            ConditionExpression:
              "#shape = :shape AND accountId = :account AND sessionId = :session AND " +
              "expiresAtMs = :end AND expiresAtMs > :now AND codeVerifier = :verifier",
            ExpressionAttributeNames: { "#shape": "shape" },
            ExpressionAttributeValues: {
              ":shape": { N: "1" },
              ":account": { S: binding.accountId },
              ":session": { S: binding.sessionId },
              ":end": { N: String(expiresAtMs) },
              ":now": { N: String(now) },
              ":verifier": { S: codeVerifier },
            },
          },
        },
      ]);
      return consumed && expiresAtMs > this.nowMs()
        ? { ...binding, state, codeVerifier, expiresAtMs }
        : null;
    });
  }

  async commit(
    binding: AccountSessionBinding,
    verified: SsoLogin,
  ): Promise<AddCharacterCommitResult> {
    return this.sanitized(async () => {
      const characterName = text.parse(verified.characterName.trim());
      const scopes = z.array(text.regex(/^\S+$/)).parse(verified.scopes);
      if (new Set(scopes).size !== scopes.length) throw new Error(FAILED);
      const stored =
        verified.refreshToken === null
          ? null
          : text.parse(await this.protector.protect(text.parse(verified.refreshToken)));
      const result = await this.accounts.linkInTransaction(
        binding.accountId,
        verified.characterId,
        async () =>
          (await this.accountOf(binding.sessionId)) === binding.accountId
            ? null
            : ("sessionEnded" as const),
        () => [
          this.liveSession(binding, this.nowMs()),
          this.put({
            ...key(`CHARACTER#${String(verified.characterId)}`, "ACCOUNT#GRANT"),
            accountId: { S: binding.accountId },
            characterName: { S: characterName },
            scopes: { S: JSON.stringify(scopes) },
            ...(stored === null ? {} : { protectedRefreshToken: { S: stored } }),
          }),
        ],
      );
      return result === "accountMissing" ? "sessionEnded" : result;
    });
  }

  private liveSession(binding: AccountSessionBinding, nowMs: number): TransactWriteItem {
    return {
      ConditionCheck: {
        TableName: this.config.tableName,
        Key: sessionKey(binding.sessionId),
        ConditionExpression: "#shape = :shape AND accountId = :account AND expiresAtMs > :now",
        ExpressionAttributeNames: { "#shape": "shape" },
        ExpressionAttributeValues: {
          ":shape": { N: "1" },
          ":account": { S: binding.accountId },
          ":now": { N: String(nowMs) },
        },
      },
    };
  }

  private put(item: Item): TransactWriteItem {
    return {
      Put: {
        TableName: this.config.tableName,
        Item: { ...item, shape: { N: "1" } },
        ConditionExpression: ABSENT,
      },
    };
  }

  private async read(expected: Item): Promise<Item | undefined> {
    const { Item: item } = await this.config.client.send(
      new GetItemCommand({
        TableName: this.config.tableName,
        Key: expected,
        ConsistentRead: true,
      }),
    );
    if (
      item &&
      (item.pk?.S !== expected.pk?.S || item.sk?.S !== expected.sk?.S || item.shape?.N !== "1")
    ) {
      throw new Error(FAILED);
    }
    return item;
  }

  private readExpiry(item: Item): number {
    return expiry.parse(Number(text.parse(item.expiresAtMs?.N)));
  }

  private async transaction(TransactItems: TransactWriteItem[]): Promise<boolean> {
    try {
      await this.config.client.send(new TransactWriteItemsCommand({ TransactItems }));
      return true;
    } catch (error) {
      if (
        error instanceof TransactionCanceledException &&
        error.CancellationReasons?.some((reason) => reason.Code === "ConditionalCheckFailed")
      )
        return false;
      throw error;
    }
  }

  private async sanitized<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw new Error(FAILED);
    }
  }
}
