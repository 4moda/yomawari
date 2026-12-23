import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { createApiLambdaHandler, createJumpGraphSource, handler } from "./aws-api-entry";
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

afterEach(() => {
  vi.restoreAllMocks();
});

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

  it("loads the published star map once, on the first use", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const universe = join(import.meta.dirname, "../../../data/universe.json");
    const read = vi.fn(() => readFile(universe, "utf8"));
    const graphs = createJumpGraphSource({ read });
    expect(read).not.toHaveBeenCalled();

    const [graph, same] = await Promise.all([graphs.load(), graphs.load()]);

    expect(graph.has(toSystemId(30000142))).toBe(true);
    expect(same).toBe(graph);
    expect(read).toHaveBeenCalledExactlyOnceWith("universe.json");
    expect(info).toHaveBeenCalledExactlyOnceWith({
      event: "star_map_loaded",
      readMs: expect.any(Number) as unknown,
      buildMs: expect.any(Number) as unknown,
    });
  });

  it("looks for the packaged star map with a warning, and tries again after a failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const read = vi.fn(() => Promise.resolve("{}"));
    const graphs = createJumpGraphSource({ read });

    // No universe file next to the source: only the package has one.
    await expect(graphs.load()).rejects.toThrow("Unable to load the packaged API universe.");
    expect(warn).toHaveBeenCalledExactlyOnceWith({
      event: "static_data_fallback",
      file: "universe.json",
      reason: "ZodError",
    });
    await expect(graphs.load()).rejects.toThrow("Unable to load the packaged API universe.");
    expect(read).toHaveBeenCalledTimes(2);
  });
});
