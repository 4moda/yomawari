import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const template = parse(
  await readFile(
    new URL("../../infra/ph/apigateway-websocket.template.yaml", import.meta.url),
    "utf8",
  ),
  { customTags: ["!Ref", "!Sub"].map((tag) => ({ tag, resolve: (value) => ({ [tag]: value }) })) },
);
const resources = (type) =>
  Object.values(template.Resources)
    .filter((resource) => resource.Type === type)
    .map((resource) => resource.Properties);

test("WebSocket ingress is closed by default and has no anonymous or client-message route", () => {
  assert.equal(template.Resources.Api.Properties.ProtocolType, "WEBSOCKET");
  assert.equal(template.Resources.Api.Properties.DisableExecuteApiEndpoint, true);
  const routes = resources("AWS::ApiGatewayV2::Route");
  assert.deepEqual(routes.map((route) => route.RouteKey).sort(), ["$connect", "$disconnect"]);
  assert.equal(routes.find((route) => route.RouteKey === "$connect").AuthorizationType, "AWS_IAM");
  for (const route of routes) assert.deepEqual(route.ApiId, { "!Ref": "Api" });
  const stage = template.Resources.Stage.Properties;
  assert.equal(stage.StageName, "ws");
  assert.equal(stage.DefaultRouteSettings.DataTraceEnabled, false);
  assert.equal(stage.AccessLogSettings, undefined);
});

test("only the two lifecycle routes on this stage can invoke the qualified phase Lambda", () => {
  const alias =
    "arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:eve-yomawari-${Phase}-websocket:live";
  const permissions = resources("AWS::Lambda::Permission");
  const stageArn = "arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/ws/";
  assert.deepEqual(permissions.map((permission) => permission.SourceArn["!Sub"]).sort(), [
    stageArn + "$connect",
    stageArn + "$disconnect",
  ]);
  for (const permission of permissions) {
    assert.equal(permission.Action, "lambda:InvokeFunction");
    assert.equal(permission.Principal, "apigateway.amazonaws.com");
    assert.equal(permission.FunctionName["!Sub"], alias);
  }
  assert.equal(
    template.Resources.ConnectionHandler.Properties.IntegrationUri["!Sub"],
    "arn:${AWS::Partition}:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/" +
      alias +
      "/invocations",
  );
});
