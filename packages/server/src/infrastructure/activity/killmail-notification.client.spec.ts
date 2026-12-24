import { describe, expect, it } from "vitest";
import { decodeFanoutNotification } from "./killmail-notification.client";

const at = "2026-01-01T01:02:03Z";
const participant = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};
const kill = {
  id: 1,
  sequence: 1,
  systemId: 1,
  occurredAt: at,
  publishedAt: at,
  totalValue: 0,
  victim: participant,
  attackers: [],
};
const frame = {
  v: 1,
  type: "killmail.observed",
  id: "example",
  at,
  killmails: [kill],
  names: {},
  tickers: {},
};
describe("raw feed notification projection", () => {
  it("only carries known public fields even inside a killmail", () => {
    const notification = decodeFanoutNotification(
      JSON.stringify({
        ...frame,
        privateContext: "extra",
        killmails: [{ ...kill, extra: "private" }],
      }),
    );
    expect(notification?.id).toBe(frame.id);
    expect(JSON.parse(Buffer.from(notification?.bytes ?? []).toString())).toEqual(frame);
  });
  it("ignores unknown v1 types and rejects malformed, oversize and mixed-cursor records", () => {
    expect(decodeFanoutNotification(JSON.stringify({ ...frame, type: "other" }))).toBeNull();
    for (const bad of [
      "{",
      JSON.stringify({ ...frame, v: 2 }),
      JSON.stringify({ ...frame, names: null }),
      JSON.stringify({ ...frame, killmails: [{}] }),
      JSON.stringify({ ...frame, id: "x".repeat(30000) }),
      JSON.stringify({ ...frame, killmails: [kill, { ...kill, cursor: 1 }] }),
    ]) {
      expect(() => decodeFanoutNotification(bad)).toThrow();
    }
  });
});
