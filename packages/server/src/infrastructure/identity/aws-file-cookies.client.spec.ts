import { generateKeyPairSync, verify } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createDevFileCookies } from "./aws-file-cookies.client";

function decode(value: string) {
  return Buffer.from(
    value.replaceAll("-", "+").replaceAll("~", "/").replaceAll("_", "="),
    "base64",
  );
}

it("signs only the dev Feed path and clears all cookies without a key lookup", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const send = vi.fn(() =>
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
  const issue = createDevFileCookies({ send });
  const cleared = await issue(0);
  expect(send).not.toHaveBeenCalled();
  const until = Date.now() + 60_000;
  const cookies = await issue(until);
  expect(Object.keys(cleared)).toEqual(Object.keys(cookies));
  expect(Object.values(cleared)).toEqual(["", "", "", ""]);
  const policy = decode(String(cookies["CloudFront-Policy"]));
  expect(JSON.parse(policy.toString())).toEqual({
    Statement: [
      {
        Resource: "https://dev-intel.evetool.space/killmails/v1/*",
        Condition: { DateLessThan: { "AWS:EpochTime": Math.floor(until / 1000) } },
      },
    ],
  });
  expect(verify("sha256", policy, publicKey, decode(String(cookies["CloudFront-Signature"])))).toBe(
    true,
  );
});
