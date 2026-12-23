import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GetObjectCommand } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { createApiLambdaHandler, handler } from "./aws-api-entry";
import type { AwsHttpApiEvent } from "./handler/aws-http-api.handler";

const proof = "synthetic-origin-proof".padEnd(48, "x");
const event = {
  version: "2.0",
  headers: { "x-yomawari-origin-proof": proof },
} as unknown as AwsHttpApiEvent; // Denied or rejected at bootstrap, before request adaptation.
const createProofClient = () => ({
  send: vi.fn().mockResolvedValue({
    Parameter: { Name: "/eve/yomawari/dev/http-origin-proof", Type: "SecureString", Value: proof },
  }),
});
const validEnv = {
  YOMAWARI_PHASE: "dev",
  YOMAWARI_WEB_ORIGIN: "https://dev-intel.evetool.space",
  AWS_REGION: "ap-northeast-1",
  YOMAWARI_DYNAMODB_TABLE_NAME: "eve-yomawari-dev-table",
  YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN:
    "arn:aws:kms:ap-northeast-1:123456789012:key/11111111-1111-1111-1111-111111111111",
  EVE_SSO_CLIENT_SECRET_PARAMETER_NAME: "/eve/yomawari/dev/eve-sso-client-secret",
};

describe("API Lambda entry", () => {
  it("exports a lazy Lambda handler", () => {
    expect(handler).toBeTypeOf("function");
  });

  it.each([
    ["YOMAWARI_DYNAMODB_TABLE_NAME", undefined],
    ["YOMAWARI_SESSION_REFRESH_TOKEN_KEY_ARN", undefined],
    ["EVE_SSO_CLIENT_SECRET_PARAMETER_NAME", undefined],
    ["YOMAWARI_WEB_ORIGIN", undefined],
    ["YOMAWARI_WEB_ORIGIN", "http://dev-intel.evetool.space"],
  ])("rejects missing or invalid %s before creating SDK clients", async (name, value) => {
    const createClients = vi.fn<NonNullable<Parameters<typeof createApiLambdaHandler>[1]>>();
    const invoke = createApiLambdaHandler(
      { ...validEnv, [name]: value },
      createClients,
      createProofClient,
    );
    expect(createClients).not.toHaveBeenCalled();
    await expect(invoke(event)).rejects.toThrow(name);
    expect(createClients).not.toHaveBeenCalled();
  });
  it("denies before any application client or credential is created, including on SSM failures", async () => {
    const createClients = vi.fn<NonNullable<Parameters<typeof createApiLambdaHandler>[1]>>();
    const send = vi.fn().mockRejectedValueOnce(new Error("synthetic provider secret"));
    const createProof = vi.fn(() => ({ send }));
    const invoke = createApiLambdaHandler(validEnv, createClients, createProof);
    expect(await invoke({ ...event, headers: {} })).toMatchObject({
      statusCode: 403,
      body: "Forbidden",
    });
    expect(createProof).not.toHaveBeenCalled();
    expect(await invoke(event)).toMatchObject({ statusCode: 403, body: "Forbidden" });
    const invalid = createApiLambdaHandler(
      { ...validEnv, YOMAWARI_PHASE: "prod" },
      createClients,
      createProof,
    );
    expect(await invalid(event)).toMatchObject({ statusCode: 403, body: "Forbidden" });
    expect(createClients).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("starts from the published universe, or with a warning looks for the packaged one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const start = async (body: string) => {
      const s3 = vi.fn().mockResolvedValue({
        Body: { transformToWebStream: () => new Blob([body]).stream() },
      });
      const clients = {
        dynamo: { send: vi.fn() },
        kms: { send: vi.fn() },
        ssm: { send: vi.fn().mockRejectedValue(new Error("synthetic")) },
        s3: { send: s3 },
      };
      const invoke = createApiLambdaHandler(validEnv, () => clients, createProofClient);
      await expect(invoke(event)).rejects.toThrow(); // No release file outside the package.
      expect((s3.mock.calls[0] as [GetObjectCommand])[0].input).toEqual({
        Bucket: "eve-common-web",
        ExpectedBucketOwner: "123456789012",
        Key: "yomawari/dev/data/universe.json",
      });
    };
    await start(await readFile(join(import.meta.dirname, "../../../data/universe.json"), "utf8"));
    expect(warn).not.toHaveBeenCalled();
    await start("{}");
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Published data not used (event=static_data_fallback, file=universe.json, reason=ZodError)",
      );
    });
    warn.mockRestore();
  });
});
