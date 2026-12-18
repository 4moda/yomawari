import { describe, expect, it, vi } from "vitest";
import { createApiLambdaHandler, handler } from "./aws-api-entry";
import type { AwsHttpApiEvent } from "./handler/aws-http-api.handler";

const unusedEvent = {} as AwsHttpApiEvent; // All cases must reject before handling the event.
const validEnv = {
  YOMAWARI_PHASE: "dev",
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_DYNAMODB_TABLE_NAME: "eve-yomawari-dev-table",
  YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN:
    "arn:aws:kms:ap-northeast-1:123456789012:key/11111111-1111-1111-1111-111111111111",
  EVE_SSO_CLIENT_SECRET_ARN:
    "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:fake/api-AbCdEf",
};

describe("API Lambda entry", () => {
  it("exports a lazy Lambda handler", () => {
    expect(handler).toBeTypeOf("function");
  });

  it.each([
    ["YOMAWARI_PHASE", "prod"],
    ["AWS_REGION", " "],
    ["AWS_REGION", "not-a-region"],
    ["YOMAWARI_DYNAMODB_TABLE_NAME", undefined],
    ["YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN", undefined],
    ["EVE_SSO_CLIENT_SECRET_ARN", undefined],
  ])("rejects missing or invalid %s before creating SDK clients", async (name, value) => {
    const createClients = vi.fn<NonNullable<Parameters<typeof createApiLambdaHandler>[1]>>();
    const invoke = createApiLambdaHandler({ ...validEnv, [name]: value }, createClients);
    expect(createClients).not.toHaveBeenCalled();
    await expect(invoke(unusedEvent)).rejects.toThrow(name);
    expect(createClients).not.toHaveBeenCalled();
  });
});
