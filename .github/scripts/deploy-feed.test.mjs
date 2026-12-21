import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(await readFile(new URL("../workflows/deploy.yml", import.meta.url), "utf8"));
const { feed, dynamodb, websocket, admission } = workflow.jobs;
const stack = (suffix) => "eve-yomawari-${{ env.PHASE }}-" + suffix;

test("the Feed and WebSocket share one Phase queue owned by the data-store job", () => {
  const queues = Object.entries(workflow.jobs).flatMap(([id, job]) =>
    job.steps.filter((s) => s.with?.stack === stack("sqs-queue-fanout")).map(() => id),
  );
  assert.deepEqual(queues, ["dynamodb"]);
  assert.ok(websocket.needs.includes("dynamodb"));
  assert.ok(feed.needs.includes("dynamodb"));
  assert.equal(dynamodb.environment, feed.environment);
  assert.equal(feed.if, undefined);
  assert.ok(!feed.needs.includes("websocket"));
});

test("normal Deploy prepares real Feed resources from the admitted archive without invoking the collector", () => {
  assert.ok(feed.needs.includes("artifact") && feed.needs.includes("admission"));
  assert.equal(feed.env.DIGEST, "${{ needs.artifact.outputs.api-code-sha256 }}");
  assert.equal(feed.env.TAG, "${{ needs.artifact.outputs.artifact-tag }}");
  assert.equal(feed.permissions["id-token"], "write");
  assert.equal(feed.environment, "${{ needs.resolve.outputs.phase }}");
  assert.ok(admission.steps.some((s) => s.run?.includes("YOMAWARI_SMOKE_FEED=true")));
  const apply = feed.steps.filter((s) => s.uses === "./.github/actions/apply-cloudformation-stack");
  assert.deepEqual(
    apply.map((s) => s.with.stack),
    [stack("sns-topic-feed"), stack("lambda-function-feed"), stack("scheduler-feed")],
  );
  for (const step of apply) {
    assert.equal(step.with.operation, undefined);
    assert.equal(
      step.with["role-arn"],
      "arn:aws:iam::${{ env.ACCOUNT }}:role/eve-yomawari-${{ env.PHASE }}-infra-cfn-role",
    );
  }
  assert.ok(apply[1].with["resource-types"].includes("AWS::Lambda::EventInvokeConfig"));
  assert.equal(apply[1].with["output-keys"], '["FeedFunctionName"]');
  assert.ok(feed.steps.some((s) => s.env?.FUNCTION?.includes(".FeedFunctionName")));
  assert.doesNotMatch(JSON.stringify(feed), /aws lambda invoke|enable-fanout|update-schedule/i);
});
