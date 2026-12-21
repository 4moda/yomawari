import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const customTags = [
  ...["!Ref", "!Sub", "!GetAtt"].map((tag) => ({
    tag,
    resolve: (value) => ({ [tag]: value }),
  })),
  ...["!If", "!Equals"].map((tag) => ({
    tag,
    collection: "seq",
    resolve: (value) => ({ [tag]: value.toJSON() }),
  })),
];
async function load(name) {
  return parse(
    await readFile(new URL(`../../infra/ph/${name}.template.yaml`, import.meta.url), "utf8"),
    {
      customTags,
    },
  );
}
const feed = await load("lambda-function-feed");
const notifications = await load("sns-topic-feed");
const schedule = await load("scheduler-feed");
const fanout = await load("lambda-function-fanout");
const queues = await load("sqs-queue-fanout");
const ref = (name) => ({ "!Ref": name });
const sub = (value) => ({ "!Sub": value });
const queueArn =
  "arn:${AWS::Partition}:sqs:${AWS::Region}:${AWS::AccountId}:eve-yomawari-${Phase}-fanout";

test("Feed uses only the verified release ZIP and a digest-bound published live alias", () => {
  assert.deepEqual(Object.keys(feed.Parameters), [
    "Phase",
    "ArtifactsBucketName",
    "ApiPackageS3Key",
    "CodeSha256",
  ]);
  assert.deepEqual(feed.Parameters.Phase.AllowedValues, ["dev", "prd"]);
  const fn = feed.Resources.FeedFunction.Properties;
  assert.deepEqual(fn.Code, {
    S3Bucket: ref("ArtifactsBucketName"),
    S3Key: ref("ApiPackageS3Key"),
  });
  assert.equal(fn.Handler, "feed.feed");
  assert.equal(fn.Runtime, "nodejs26.x");
  assert.deepEqual(fn.Architectures, ["arm64"]);
  assert.deepEqual(feed.Resources.FeedVersion.Properties, {
    FunctionName: ref("FeedFunction"),
    CodeSha256: ref("CodeSha256"),
  });
  assert.deepEqual(feed.Resources.FeedLive.Properties, {
    Name: "live",
    FunctionName: ref("FeedFunction"),
    FunctionVersion: { "!GetAtt": "FeedVersion.Version" },
  });
  assert.deepEqual(feed.Outputs.FeedFunctionName.Value, ref("FeedFunction"));
  assert.deepEqual(feed.Outputs.FeedLiveAliasArn.Value, ref("FeedLive"));
});

test("Feed has one Phase-bound writer, bounded async retries and no public invocation grant", () => {
  const fn = feed.Resources.FeedFunction.Properties;
  assert.deepEqual(fn.FunctionName, sub("eve-yomawari-${Phase}-feed"));
  assert.deepEqual(
    fn.Role,
    sub("arn:${AWS::Partition}:iam::${AWS::AccountId}:role/eve-yomawari-${Phase}-lambda-feed"),
  );
  assert.deepEqual(fn.Environment.Variables, { YOMAWARI_PHASE: ref("Phase") });
  assert.equal(fn.ReservedConcurrentExecutions, 1);
  assert.equal(fn.Timeout, 55);
  assert.equal(feed.Resources.FeedAsyncInvocation.DependsOn, "FeedLive");
  assert.deepEqual(feed.Resources.FeedAsyncInvocation.Properties, {
    FunctionName: ref("FeedFunction"),
    Qualifier: "live",
    MaximumRetryAttempts: 0,
    MaximumEventAgeInSeconds: 60,
  });
  for (const resource of Object.values(feed.Resources)) {
    assert.ok(
      !["AWS::Lambda::Permission", "AWS::Lambda::Url", "AWS::IAM::Role"].includes(resource.Type),
    );
  }
  const logs = feed.Resources.FeedLogGroup;
  assert.equal(logs.Properties.RetentionInDays, 14);
  assert.equal(logs.DeletionPolicy, "Retain");
  assert.equal(logs.UpdateReplacePolicy, "Retain");
});

test("SNS has no arbitrary target inputs and grants only this topic delivery to its Phase queue", () => {
  assert.deepEqual(Object.keys(notifications.Parameters), ["Phase"]);
  assert.deepEqual(notifications.Parameters.Phase.AllowedValues, ["dev", "prd"]);
  assert.deepEqual(
    notifications.Resources.FeedTopic.Properties.TopicName,
    sub("eve-yomawari-${Phase}-feed"),
  );
  const policy = notifications.Resources.FanoutQueuePolicy.Properties;
  assert.deepEqual(policy.Queues, [
    sub(
      "https://sqs.${AWS::Region}.${AWS::URLSuffix}/${AWS::AccountId}/eve-yomawari-${Phase}-fanout",
    ),
  ]);
  assert.deepEqual(policy.PolicyDocument.Statement, [
    {
      Sid: "ReceiveOnlyThisPhaseFeedTopic",
      Effect: "Allow",
      Principal: { Service: "sns.amazonaws.com" },
      Action: "sqs:SendMessage",
      Resource: sub(queueArn),
      Condition: {
        ArnEquals: { "aws:SourceArn": ref("FeedTopic") },
        StringEquals: { "aws:SourceAccount": ref("AWS::AccountId") },
      },
    },
  ]);
  assert.equal(notifications.Resources.FanoutSubscription.DependsOn, "FanoutQueuePolicy");
  assert.deepEqual(notifications.Resources.FanoutSubscription.Properties, {
    TopicArn: ref("FeedTopic"),
    Protocol: "sqs",
    Endpoint: sub(queueArn),
    RawMessageDelivery: true,
  });
  assert.deepEqual(notifications.Outputs.FeedTopicArn.Value, ref("FeedTopic"));
  assert.ok(Object.values(queues.Resources).every((r) => r.Type !== "AWS::SQS::QueuePolicy"));
});

test("Scheduler and fanout remain disabled with Scheduler invoking only its dedicated live alias", () => {
  assert.equal(schedule.Resources.FeedSchedule.Properties.State, "DISABLED");
  assert.deepEqual(schedule.Resources.FeedSchedule.Properties.Target, {
    Arn: {
      "Fn::Sub":
        "arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:${FeedFunctionName}:live",
    },
    RoleArn: {
      "Fn::Sub":
        "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/eve-yomawari-${Phase}-feed-scheduler-role",
    },
    RetryPolicy: { MaximumEventAgeInSeconds: 60, MaximumRetryAttempts: 0 },
  });
  assert.ok(schedule.Rules.FeedNameMatchesPhase);
  assert.equal(schedule.Resources.FeedSchedule.Properties.Name, "read-feed");
  assert.deepEqual(schedule.Resources.FeedSchedule.Properties.GroupName, {
    Ref: "FeedScheduleGroup",
  });
  assert.deepEqual(schedule.Outputs.FeedScheduleArn.Value, {
    "Fn::Sub":
      "arn:${AWS::Partition}:scheduler:${AWS::Region}:${AWS::AccountId}:schedule/${FeedScheduleGroup}/read-feed",
  });
  assert.equal(fanout.Parameters.EnableFanout.Default, "false");
  assert.deepEqual(fanout.Resources.FanoutConsumer.Properties.Enabled, {
    "!If": ["PollFanoutQueue", true, false],
  });
});
