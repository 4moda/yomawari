import { describe, expect, it } from "vitest";
import { loadLinkedSessions } from "./linked-session.loader";

const link = { sessionId: "second", characterId: 90000002, characterName: "Second Pilot" };

describe("loadLinkedSessions", () => {
  it("reads what was stored, and refuses anything else", () => {
    expect(loadLinkedSessions(JSON.stringify([link]))).toEqual([link]);
    expect(() => loadLinkedSessions(JSON.stringify([{ ...link, characterId: "x" }]))).toThrow();
    expect(() => loadLinkedSessions("{}")).toThrow();
    expect(() => loadLinkedSessions("")).toThrow();
  });
});
