import { describe, expect, it, vi } from "vitest";
import { createIntelDictionary } from "@yomawari/shared/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { LocalIntelBoard } from "./local-intel-board.usecase";

describe("LocalIntelBoard", () => {
  it("looks up names only from structured lines and still applies local continuations and clears", async () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const systemId = toSystemId(123);
    const pilot = { id: toCharacterId(456), name: "Aster" };
    const resolve = vi.fn((names: readonly string[]) =>
      Promise.resolve(new Map(names.includes(pilot.name) ? [["aster", pilot]] : [])),
    );
    const board = new LocalIntelBoard(
      new IntelInterpreter(
        createIntelDictionary([{ id: systemId, name: "Example" }], [{ id: 42, names: ["Loki"] }]),
      ),
      resolve,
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
    await board.read(owner, [line("Velvet Lantern", -1)]);
    expect(resolve).not.toHaveBeenCalled();
    expect(board.reports(owner)).toHaveLength(0);

    const localContinuation = line("Aster", 2);
    await board.read(owner, [
      line("  Example Aster.  ", 0),
      line("Loki  Ember +2", 1),
      localContinuation,
    ]);
    expect(resolve.mock.calls).toEqual([[["Aster", "Ember"]]]);
    await board.read(other, [line("Example Loki", 0)]);
    expect(board.reports(owner)).toHaveLength(1);
    expect(board.reports(owner)[0]?.report).toMatchObject({
      systemId,
      pilots: [pilot],
      shipTypeIds: [42],
      count: 2,
      time: localContinuation.time,
    });
    await board.read(owner, [line("clr", 3)]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(board.reports(owner)[0]?.report.status).toBe("clear");
    expect(board.reports(other)[0]?.report.status).toBe("sighting");
  });
});
