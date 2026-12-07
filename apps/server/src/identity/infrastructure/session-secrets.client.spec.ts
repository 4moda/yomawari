import { describe, expect, it } from "vitest";
import { NodeSessionSecrets } from "./session-secrets.client";

describe("NodeSessionSecrets", () => {
  const secrets = new NodeSessionSecrets();

  it("makes a new 32-byte secret each time", () => {
    const secret = secrets.newSecret();

    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes in base64url
    expect(secrets.newSecret()).not.toBe(secret);
  });

  it("keys a secret by its SHA-256 in hex", () => {
    expect(secrets.idOf("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
