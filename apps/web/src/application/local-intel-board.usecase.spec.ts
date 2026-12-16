import { describe, expect, it } from "vitest";
import { createIntelDictionary } from "@yomawari/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/domain/intel/intel-interpreter.service";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { toOwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import { LocalIntelBoard } from "./local-intel-board.usecase";

describe("LocalIntelBoard", () => {
  it("joins continuations and clears only the owner's board", async () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const systemId = toSystemId(123);
    const board = new LocalIntelBoard(
      new IntelInterpreter(
        createIntelDictionary([{ id: systemId, name: "Example" }], [{ id: 42, names: ["Loki"] }]),
      ),
      () => Promise.resolve(new Map()),
      () => now,
    );
    const owner = toOwnerId("character:1");
    const other = toOwnerId("character:2");
    const line = (text: string, seconds: number) => ({
      channel: "Intel",
      speaker: "Someone",
      text,
      time: new Date(now.getTime() + seconds * 1000),
    });
    await board.read(owner, [line("Example Loki", 0), line("+2", 1)]);
    await board.read(other, [line("Example Loki", 0)]);
    expect(board.reports(owner)).toHaveLength(1);
    expect(board.reports(owner)[0]?.report.count).toBe(2);
    await board.read(owner, [line("clr", 2)]);
    expect(board.reports(owner)[0]?.report.status).toBe("clear");
    expect(board.reports(other)[0]?.report.status).toBe("sighting");
  });
});
