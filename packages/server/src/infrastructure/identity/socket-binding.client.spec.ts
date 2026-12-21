import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { socketBinding } from "./socket-binding.client";
describe("session-bound WebSocket tickets", () => {
  const session = {
    characterId: toCharacterId(42),
    createdAt: new Date(1),
    expiresAt: new Date(2000),
    scopes: ["read", "write"],
  };
  it("preserves equivalent scopes, not identity, privileges or lifetime changes", () => {
    const binding = socketBinding(session);
    expect(binding).toMatch(/^[a-f0-9]{64}$/);
    expect(socketBinding({ ...session, scopes: ["write", "read", "read"] })).toBe(binding);
    for (const change of [
      { characterId: toCharacterId(43) },
      { createdAt: new Date(2) },
      { expiresAt: new Date(3000) },
      { scopes: ["read"] },
    ])
      expect(socketBinding({ ...session, ...change })).not.toBe(binding);
  });
});
