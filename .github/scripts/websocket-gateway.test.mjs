import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const tags = ["!Ref", "!Sub"].map((tag) => ({ tag, resolve: (value) => ({ [tag]: value }) }));
async function load(file) {
  return parse(await readFile(new URL("../../infra/ph/" + file, import.meta.url), "utf8"), {
    customTags: tags,
  });
}
const shell = await load("apigateway-websocket.template.yaml");
const template = await load("apigateway-websocket-routes.template.yaml");
const exportName = { "!Sub": "eve-yomawari-${Phase}-websocket-api-id" };
const apiId = { "!Ref": "WebSocketApiId" };
const resources = (type) =>
  Object.values(template.Resources)
    .filter((r) => r.Type === type)
    .map((r) => r.Properties);
test("a Phase API ID can be pinned before a role may create child resources", () => {
  assert.deepEqual(Object.keys(shell.Resources), ["Api"]);
  assert.deepEqual(shell.Outputs.WebSocketApiId, {
    Value: { "!Ref": "Api" },
    Export: { Name: exportName },
  });
  assert.deepEqual(Object.keys(template.Parameters), ["Phase", "WebSocketApiId"]);
  assert.equal(template.Parameters.WebSocketApiId.AllowedPattern, "^[a-z0-9]{10}$");
  assert.equal(resources("AWS::ApiGatewayV2::Api").length, 0);
  for (const child of Object.values(template.Resources).filter((r) =>
    r.Type.startsWith("AWS::ApiGatewayV2::"),
  ))
    assert.deepEqual(child.Properties.ApiId, apiId);
});

test("WebSocket ingress is closed by default and has no anonymous or client-message route", () => {
  assert.equal(shell.Resources.Api.Properties.ProtocolType, "WEBSOCKET");
  assert.deepEqual(shell.Resources.Api.Properties.DisableExecuteApiEndpoint, {
    "!Ref": "DisableNativeEndpoint",
  });
  assert.equal(shell.Parameters.DisableNativeEndpoint.Default, "true");
  assert.deepEqual(shell.Parameters.DisableNativeEndpoint.AllowedValues, ["true", "false"]);
  const routes = resources("AWS::ApiGatewayV2::Route");
  assert.deepEqual(routes.map((route) => route.RouteKey).sort(), ["$connect", "$disconnect"]);
  assert.equal(routes.find((route) => route.RouteKey === "$connect").AuthorizationType, "AWS_IAM");
  for (const route of routes) assert.deepEqual(route.ApiId, apiId);
  const stage = template.Resources.Stage.Properties;
  assert.equal(stage.StageName, "ws");
  assert.equal(stage.DefaultRouteSettings.DataTraceEnabled, false);
  assert.equal(stage.AccessLogSettings, undefined);
  assert.equal(stage.DefaultRouteSettings.LoggingLevel, "OFF");
});

test("only the two lifecycle routes on this stage can invoke the qualified phase Lambda", () => {
  const alias =
    "arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:eve-yomawari-${Phase}-websocket:live";
  const permissions = resources("AWS::Lambda::Permission");
  const stageArn =
    "arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${WebSocketApiId}/ws/";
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
