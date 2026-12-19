import { describe, expect, it, vi } from "vitest";
import { createRealtimeHandler } from "./realtime.handler";

describe("createRealtimeHandler", () => {
  it("only issues tickets while an HTTP server is attached and listening", () => {
    const tickets = {
      issue: vi.fn(),
      verify: vi.fn(),
      invalidate: vi.fn(),
      prune: vi.fn(),
      clear: vi.fn(),
    };
    const handler = createRealtimeHandler("http://127.0.0.1:4201", false, tickets, {
      sessionKey: vi.fn(),
      current: vi.fn(),
    });
    expect(
      handler.issue({
        id: "session",
        characterId: 1,
        scopes: [],
        createdAt: new Date(0),
        expiresAt: new Date(5000),
      }),
    ).toBeNull();
    expect(tickets.issue).not.toHaveBeenCalled();
    handler.close();
    handler.close();
    expect(tickets.clear).toHaveBeenCalledTimes(1);
  });
});
