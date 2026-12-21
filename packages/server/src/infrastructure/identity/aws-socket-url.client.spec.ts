import { Sha256 } from "@aws-crypto/sha256-js";
import { AssumeRoleCommand } from "@aws-sdk/client-sts";
import { HttpRequest } from "@smithy/core/protocols";
import { SignatureV4 } from "@smithy/signature-v4";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expect, it, vi } from "vitest";
import { socketBinding } from "./socket-binding.client";
import { createAwsSocketIssuer } from "./aws-socket-url.client";

const now = Date.UTC(2026, 1, 2, 3, 4, 5);
const config = {
  phase: "dev",
  region: "ap-northeast-1",
  webOrigin: "https://dev-intel.evetool.space",
  sessionKeyArn: "arn:aws:kms:ap-northeast-1:123456789012:key/11111111-1111-1111-1111-111111111111",
  apiId: "a1b2c3d4e5",
} as const;
const session = {
  id: toSessionId("a".repeat(64)),
  characterName: "Test",
  characterId: toCharacterId(42),
  createdAt: new Date(now - 60_000),
  expiresAt: new Date(now + 60 * 60_000),
  scopes: ["read"],
};
const c = {
  AccessKeyId: "EXAMPLE",
  SecretAccessKey: "synthetic-key",
  SessionToken: "test+/=",
  Expiration: new Date(now + 15 * 60_000),
};
function fixture() {
  const send = vi.fn((_command: AssumeRoleCommand) =>
    Promise.resolve({ Credentials: c, $metadata: {} }),
  );
  const issue = createAwsSocketIssuer(config, { send }, () => now);
  return { send, issue };
}

describe("cloud connection URL", () => {
  it("preserves the SDK signature for the native upgrade while exposing only the viewer host", async () => {
    const { issue, send } = fixture();
    const ticket = await issue(session);
    if (!ticket) throw new Error("No test ticket");
    const url = new URL(ticket.url);
    expect(url.origin + url.pathname).toBe("wss://dev-intel.evetool.space/ws");
    expect(ticket.expiresAt).toBe(new Date(now + 300_000).toISOString());
    expect(ticket.sessionBound).toBeUndefined();
    const hostname = "a1b2c3d4e5.execute-api.ap-northeast-1.amazonaws.com";
    const query = {
      v: "1",
      characterId: "42",
      sessionHash: session.id,
      binding: socketBinding(session),
    };
    const sdk = new SignatureV4({
      service: "execute-api",
      region: config.region,
      sha256: Sha256,
      credentials: {
        accessKeyId: c.AccessKeyId,
        secretAccessKey: c.SecretAccessKey,
        sessionToken: c.SessionToken,
      },
    });
    const signed = await sdk.presign(
      new HttpRequest({ hostname, headers: { host: hostname }, method: "GET", path: "/ws", query }),
      { expiresIn: 300, signingDate: new Date(now) },
    );
    expect(Object.fromEntries(url.searchParams)).toEqual(signed.query);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.href).not.toContain(c.SecretAccessKey);
    await issue(session);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      RoleArn: "arn:aws:iam::123456789012:role/eve-yomawari-dev-ws-signer",
      DurationSeconds: 900,
    });
  });

  it("never signs an expired session or beyond its expiry", async () => {
    const { issue, send } = fixture();
    expect(await issue({ ...session, expiresAt: new Date(now) })).toBeNull();
    expect(send).not.toHaveBeenCalled();
    const ticket = await issue({ ...session, expiresAt: new Date(now + 100_100) });
    if (!ticket) throw new Error("No test ticket");
    expect(ticket.expiresAt).toBe(new Date(now + 100_000).toISOString());
    expect(new URL(ticket.url).searchParams.get("X-Amz-Expires")).toBe("100");
  });

  it("never signs beyond the lifetime of the temporary credentials", async () => {
    const send = vi
      .fn()
      .mockResolvedValue({ Credentials: { ...c, Expiration: new Date(now + 34_000) } });
    const issue = createAwsSocketIssuer(config, { send }, () => now);
    expect((await issue(session))?.expiresAt).toBe(new Date(now + 34_000).toISOString());
  });

  it("returns no capability when STS is unavailable; never falls back to Lambda credentials", async () => {
    const issue = createAwsSocketIssuer(
      config,
      { send: vi.fn().mockRejectedValue(new Error("synthetic upstream detail")) },
      () => now,
    );
    expect(await issue(session)).toBeNull();
  });

  it.each([
    { apiId: "https://example.test/ws" },
    { webOrigin: "https://intel.evetool.space" },
    { region: "us-east-1" },
  ])("refuses mismatched native or viewer config before contacting STS", (change) => {
    const { send } = fixture();
    expect(() => createAwsSocketIssuer({ ...config, ...change }, { send })).toThrow(
      "Invalid WebSocket API configuration",
    );
    expect(send).not.toHaveBeenCalled();
  });
});
