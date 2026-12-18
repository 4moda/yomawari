import {
  GetItemCommand,
  TransactWriteItemsCommand,
  type AttributeValue,
  type GetItemCommandOutput,
  type TransactWriteItemsCommandOutput,
  type TransactWriteItem,
} from "@aws-sdk/client-dynamodb";
import { z } from "zod";
import {
  createAccount,
  toAccountId,
  type Account,
  type AccountId,
} from "@yomawari/shared/domain/identity/account.entity";
import {
  toCharacterId,
  type CharacterId,
} from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  AccountCreateResult,
  AccountLinkResult,
  AccountRepository,
} from "../../../application/identity/account-repository.port";

export interface AccountDynamoClient {
  send(command: GetItemCommand): Promise<GetItemCommandOutput>;
  send(command: TransactWriteItemsCommand): Promise<TransactWriteItemsCommandOutput>;
}

export interface AccountDynamoConfig {
  readonly phase: string;
  readonly tableName: string;
  readonly client: AccountDynamoClient;
}

type Item = Record<string, AttributeValue>;
const FAILED = "Unable to store or read account membership.";
const ABSENT = "attribute_not_exists(pk)";
const MAX_ATTEMPTS = 3;

export function dynamoAccountKey(id: AccountId): Item {
  return { pk: { S: `ACCOUNT#${id}` }, sk: { S: "MEMBERS" } };
}

function claimKey(characterId: CharacterId): Item {
  return { pk: { S: `CHARACTER#${String(characterId)}` }, sk: { S: "ACCOUNT#CLAIM" } };
}

export class DynamoAccountRepository implements AccountRepository {
  constructor(private readonly config: AccountDynamoConfig) {
    if (
      (config.phase !== "dev" && config.phase !== "prd") ||
      config.tableName !== `eve-yomawari-${config.phase}-table`
    ) {
      throw new Error("A Phase-matched account table is required.");
    }
  }

  async get(id: AccountId): Promise<Account | null> {
    return this.sanitized(async () => (await this.readAccount(id))?.account ?? null);
  }

  async accountOf(characterId: CharacterId): Promise<AccountId | null> {
    return this.sanitized(async () => this.readClaim(characterId));
  }

  async create(id: AccountId, characterId: CharacterId): Promise<AccountCreateResult> {
    return this.sanitized(async () => {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const claimed = await this.readClaim(characterId);
        if (claimed !== null) return claimed === id ? "alreadyLinked" : "characterClaimed";
        const current = await this.readAccount(id);
        if (current)
          return current.account.characterIds.includes(characterId)
            ? "alreadyLinked"
            : "accountExists";
        if (await this.write(createAccount(id, [characterId]), characterId, null)) return "created";
      }
      throw new Error(FAILED);
    });
  }

  async link(id: AccountId, characterId: CharacterId): Promise<AccountLinkResult> {
    return this.linkInTransaction<never>(
      id,
      characterId,
      () => Promise.resolve(null),
      () => [],
    );
  }

  /** Adds authorization and extra writes to the same roster/claim transaction. The early
   * check maps a terminal denial; its transaction ConditionCheck remains authoritative.
   */
  async linkInTransaction<T extends string>(
    id: AccountId,
    characterId: CharacterId,
    authorizationFailure: () => Promise<T | null>,
    extraWrites: () => readonly TransactWriteItem[],
  ): Promise<AccountLinkResult | T> {
    return this.sanitized(async () => {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const failure = await authorizationFailure();
        if (failure !== null) return failure;
        const current = await this.readAccount(id);
        if (!current) return "accountMissing";
        const claimed = await this.readClaim(characterId);
        if (claimed !== null) return claimed === id ? "alreadyLinked" : "characterClaimed";
        const next = createAccount(id, [...current.account.characterIds, characterId]);
        if (await this.write(next, characterId, current.body, extraWrites())) return "linked";
      }
      throw new Error(FAILED);
    });
  }

  private async getItem(key: Item): Promise<Item | undefined> {
    const { Item: item } = await this.config.client.send(
      new GetItemCommand({ TableName: this.config.tableName, Key: key, ConsistentRead: true }),
    );
    if (item && (item.pk?.S !== key.pk?.S || item.sk?.S !== key.sk?.S || item.shape?.N !== "1")) {
      throw new Error(FAILED);
    }
    return item;
  }

  private async readAccount(id: AccountId): Promise<{ account: Account; body: string } | null> {
    const item = await this.getItem(dynamoAccountKey(id));
    if (!item) return null;
    const body = z.string().parse(item.body?.S);
    const ids = z.array(z.number()).parse(JSON.parse(body)).map(toCharacterId);
    return { account: createAccount(id, ids), body };
  }

  private async readClaim(characterId: CharacterId): Promise<AccountId | null> {
    const row = await this.getItem(claimKey(characterId));
    return row ? toAccountId(z.string().parse(row.accountId?.S)) : null;
  }

  private async write(
    account: Account,
    characterId: CharacterId,
    previousBody: string | null,
    extraWrites: readonly TransactWriteItem[] = [],
  ): Promise<boolean> {
    const TableName = this.config.tableName;
    try {
      await this.config.client.send(
        new TransactWriteItemsCommand({
          TransactItems: [
            {
              Put: {
                TableName,
                Item: {
                  ...dynamoAccountKey(account.id),
                  shape: { N: "1" },
                  body: { S: JSON.stringify(account.characterIds) },
                },
                ...(previousBody === null
                  ? { ConditionExpression: ABSENT }
                  : {
                      ConditionExpression: "#shape = :shape AND #body = :previous",
                      ExpressionAttributeNames: { "#shape": "shape", "#body": "body" },
                      ExpressionAttributeValues: {
                        ":shape": { N: "1" },
                        ":previous": { S: previousBody },
                      },
                    }),
              },
            },
            {
              Put: {
                TableName,
                Item: { ...claimKey(characterId), shape: { N: "1" }, accountId: { S: account.id } },
                ConditionExpression: ABSENT,
              },
            },
            ...extraWrites,
          ],
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === "TransactionCanceledException") return false;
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
