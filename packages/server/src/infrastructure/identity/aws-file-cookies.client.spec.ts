import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwsSsmClient } from "./aws-eve-client-secret.client";
import { createAwsFileCookies } from "./aws-file-cookies.client";

function decode(value: string) {
  return Buffer.from(
    value.replaceAll("-", "+").replaceAll("~", "/").replaceAll("_", "="),
    "base64",
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createAwsFileCookies", () => {
  it.each([
    ["dev", "https://dev-intel.evetool.space"],
    ["prd", "https://intel.evetool.space/"],
  ] as const)(
    "signs only the %s Feed path with the %s signing key and clears cookies without lookup",
    async (phase, webOrigin) => {
      const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const send = vi.fn<AwsSsmClient["send"]>(() =>
        Promise.resolve({
          $metadata: {},
          Parameter: {
            Type: "SecureString" as const,
            Value: JSON.stringify({
              id: "K123",
              key: privateKey.export({ type: "pkcs8", format: "pem" }),
            }),
          },
        }),
      );
      const issue = createAwsFileCookies({ phase, webOrigin }, { send });
      const cleared = await issue(0);
      expect(send).not.toHaveBeenCalled();
      const until = Date.now() + 60_000;
      const cookies = await issue(until);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]?.[0].input).toEqual({
        Name: `/eve/yomawari/${phase}/feed-cookie-private-key`,
        WithDecryption: true,
      });
      expect(Object.keys(cleared)).toEqual(Object.keys(cookies));
      expect(Object.values(cleared)).toEqual(["", "", "", ""]);
      const policy = decode(String(cookies["CloudFront-Policy"]));
      expect(JSON.parse(policy.toString())).toEqual({
        Statement: [
          {
            Resource: `${new URL(webOrigin).origin}/killmails/v1/*`,
            Condition: { DateLessThan: { "AWS:EpochTime": Math.floor(until / 1000) } },
          },
        ],
      });
      expect(
        verify("sha256", policy, publicKey, decode(String(cookies["CloudFront-Signature"]))),
      ).toBe(true);
    },
  );

  it("returns no cookies (fail-closed) when signing key is missing, non-SecureString, or invalid", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const send = vi
      .fn<AwsSsmClient["send"]>()
      .mockRejectedValueOnce(new Error("ParameterNotFound"))
      .mockResolvedValueOnce({ $metadata: {}, Parameter: { Type: "String", Value: "{}" } })
      .mockResolvedValueOnce({ $metadata: {}, Parameter: { Type: "SecureString", Value: "{}" } });
    const issue = createAwsFileCookies(
      { phase: "prd", webOrigin: "https://intel.evetool.space" },
      { send },
    );
    const until = Date.now() + 60_000;
    expect(await issue(until)).toEqual({});
    expect(await issue(until)).toEqual({});
    expect(await issue(until)).toEqual({});
    expect(log.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [{ event: "feed_cookie_signing_failed" }]),
    );
  });

  it("rejects invalid phase or webOrigin", () => {
    const send = vi.fn<AwsSsmClient["send"]>();
    const ssm: AwsSsmClient = { send };
    expect(() =>
      createAwsFileCookies({ phase: "prod", webOrigin: "https://intel.evetool.space" }, ssm),
    ).toThrow(/YOMAWARI_PHASE/);
    expect(() =>
      createAwsFileCookies({ phase: "prd", webOrigin: "http://intel.evetool.space" }, ssm),
    ).toThrow(/YOMAWARI_WEB_ORIGIN/);
    expect(() =>
      createAwsFileCookies(
        { phase: "prd", webOrigin: "https://user:pass@intel.evetool.space" },
        ssm,
      ),
    ).toThrow(/YOMAWARI_WEB_ORIGIN/);
    expect(send).not.toHaveBeenCalled();
  });
});
