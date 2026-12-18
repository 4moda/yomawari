import { describe, expect, it } from "vitest";
import { decodeKillmailObserved } from "./killmail-observed.client";

const participant = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: 1,
  shipGroupId: 2,
};
const kill = {
  id: 1,
  sequence: 0,
  systemId: 2,
  occurredAt: "2026-12-15T01:02:30Z",
  publishedAt: "2026-12-15T01:03:00Z",
  totalValue: 0,
  victim: participant,
  attackers: [participant],
};
const frame = {
  v: 1,
  type: "killmail.observed",
  id: "event",
  at: "2026-12-15T01:03:00Z",
  names: {},
  tickers: {},
  killmails: [kill],
};

describe("decodeKillmailObserved", () => {
  it("decodes a server message and ignores unknown fields", () => {
    expect(decodeKillmailObserved(JSON.stringify({ ...frame, extra: true }))).toEqual(frame);
  });
  it("preserves omitted markers", () => {
    const value = {
      ...frame,
      killmails: [],
      omitted: [{ id: 1, sequence: 2, systemId: 3, occurredAt: kill.occurredAt }],
    };
    expect(decodeKillmailObserved(JSON.stringify(value))).toEqual(value);
  });
  it("keeps explicit publication order and rejects a partially tagged frame", () => {
    const modern = {
      ...frame,
      replay: true,
      killmails: [{ ...kill, cursor: 10_001 }],
      omitted: [{ id: 2, sequence: 1, systemId: 3, occurredAt: kill.occurredAt, cursor: 10_002 }],
    };
    expect(decodeKillmailObserved(JSON.stringify(modern))).toEqual(modern);
    expect(decodeKillmailObserved(JSON.stringify({ ...modern, killmails: [kill] }))).toBeNull();
    expect(
      decodeKillmailObserved(
        JSON.stringify({
          ...modern,
          killmails: [{ ...kill, cursor: Number.MAX_SAFE_INTEGER + 1 }],
        }),
      ),
    ).toBeNull();
  });

  it("rejects malformed or unsupported messages", () => {
    for (const value of [
      null,
      {},
      "{",
      JSON.stringify({ ...frame, v: 2 }),
      JSON.stringify({ ...frame, type: "other" }),
      JSON.stringify({ ...frame, names: null }),
      JSON.stringify({ ...frame, killmails: [{ ...kill, publishedAt: null }] }),
      JSON.stringify({ ...frame, omitted: [{ id: 1 }] }),
      JSON.stringify({ ...frame, omitted: null }),
    ]) {
      expect(decodeKillmailObserved(value)).toBeNull();
    }
  });
});
