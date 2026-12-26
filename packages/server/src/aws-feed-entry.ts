import { schedulerExecutionId } from "./utils/logger";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { PublishCommand, SNSClient, type PublishCommandOutput } from "@aws-sdk/client-sns";
import { CollectFeed } from "./application/activity/collect-feed.usecase";
import { PrepareKillmailFiles } from "./application/activity/prepare-killmail-files.usecase";
import { DynamoFeedCheckpointRepository } from "./infrastructure/activity/dynamo-feed-checkpoint.repository";
import {
  DynamoFeedReadBudgetRepository,
  type FeedReadBudgetDynamoClient,
} from "./infrastructure/activity/dynamo-feed-read-budget.repository";
import { EsiNamesClient } from "./infrastructure/activity/esi-names.client";
import { FeedGenerationRepository } from "./infrastructure/activity/feed-generation.repository";
import { FeedNotificationClient } from "./infrastructure/activity/feed-notification.client";
import { SDE_SHIP_GROUPS, shipGroupsOf } from "./infrastructure/activity/sde-ship-groups.loader";
import { EsiTickersClient } from "./infrastructure/activity/esi-tickers.client";
import {
  S3FeedPublicationRepository,
  type FeedPublicationS3Client,
} from "./infrastructure/activity/s3-feed-publication.repository";
import { ZkillboardFeedClient } from "./infrastructure/activity/zkillboard-feed.client";
import { parseShipNameFile } from "./infrastructure/intel/ship-name-file.repository";
import {
  readPublished,
  S3StaticDataRepository,
  type StaticDataS3Client,
} from "./infrastructure/static-data/s3-static-data.repository";

interface FeedContext {
  readonly invokedFunctionArn: string;
  getRemainingTimeInMillis(): number;
}

interface FeedClients {
  dynamo: FeedReadBudgetDynamoClient;
  s3: FeedPublicationS3Client & StaticDataS3Client;
  sns: {
    send(
      command: PublishCommand,
      options: { abortSignal: AbortSignal },
    ): Promise<PublishCommandOutput>;
  };
}

/** No event body controls endpoints, account, Phase, checkpoint or output keys. */
export function createFeedLambdaHandler(
  env: Readonly<Record<string, string | undefined>>,
  clients: (region: string) => FeedClients = (region) => ({
    dynamo: new DynamoDBClient({ region, maxAttempts: 1 }),
    s3: new S3Client({ region, maxAttempts: 1 }),
    sns: new SNSClient({ region, maxAttempts: 1 }),
  }),
) {
  return async (event: unknown, context: FeedContext) => {
    const phase = env["YOMAWARI_PHASE"];
    const region = env["AWS_REGION"];
    const interval = env["YOMAWARI_FEED_INTERVAL_MINUTES"] ?? "";
    if (
      (phase !== "dev" && phase !== "prd") ||
      !region ||
      !/^[a-z]{2}-[a-z0-9-]+-\d+$/.test(region) ||
      !/^[1-9]\d*$/.test(interval)
    )
      throw new Error("Invalid Feed configuration.");
    const match = new RegExp(
      `^arn:aws:lambda:${region}:([0-9]{12}):function:eve-yomawari-${phase}-feed:live$`,
    ).exec(context.invokedFunctionArn);
    const account = match?.[1];
    if (!account) throw new Error("Feed requires its same-Phase live alias.");
    const aws = clients(region);
    const deadline = new AbortController();
    const fetchBounded: typeof fetch = (input, init) =>
      fetch(input, {
        ...init,
        signal: AbortSignal.any([deadline.signal, ...(init?.signal ? [init.signal] : [])]),
      });
    try {
      const shipGroups = await readPublished(
        new S3StaticDataRepository(phase, account, aws.s3),
        "ships.json",
        (json) => shipGroupsOf(parseShipNameFile(json)),
        () => SDE_SHIP_GROUPS,
      );
      const collect = new CollectFeed({
        checkpoints: new DynamoFeedCheckpointRepository(phase, aws.dynamo),
        generations: new FeedGenerationRepository(
          new S3FeedPublicationRepository(phase, account, aws.s3),
        ),
        notifications: new FeedNotificationClient({
          publish: async (body) => {
            const result = await aws.sns.send(
              new PublishCommand({
                TopicArn: `arn:aws:sns:${region}:${account}:eve-yomawari-${phase}-feed`,
                Message: body,
              }),
              { abortSignal: AbortSignal.timeout(2_000) },
            );
            if (!result.MessageId) throw new Error("Feed notification acknowledgement is missing.");
          },
        }),
        budget: new DynamoFeedReadBudgetRepository(phase, aws.dynamo),
        source: new ZkillboardFeedClient(fetchBounded),
        prepare: new PrepareKillmailFiles(
          new EsiNamesClient(fetchBounded),
          new EsiTickersClient(fetchBounded),
          shipGroups,
        ),
        // Two minutes of slack over the schedule interval before a silence counts as a break.
        breakMs: (Number(interval) + 2) * 60_000,
      });
      return await collect.execute({
        remainingMs: () => context.getRemainingTimeInMillis(),
        schedulerExecutionId: schedulerExecutionId(event),
      });
    } finally {
      deadline.abort();
    }
  };
}

export const feed = createFeedLambdaHandler(process.env);
