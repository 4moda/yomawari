import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createIntelDictionary } from "./intel-dictionary.value";
import { IntelInterpreter } from "./intel-interpreter.service";
import { REPORT_COUNT_MAX, REPORT_SHIPS_MAX, type IntelReport } from "./intel-report.value";

// Every line and name here is made up; only the shapes are those of intel.
const AB = toSystemId(30000001);
const CD = toSystemId(30000002);
const interpreter = new IntelInterpreter(
  createIntelDictionary(
    [
      { id: AB, name: "AB-123" },
      { id: CD, name: "CD-456" },
      { id: toSystemId(30000003), name: "Old Sample Star" },
    ],
    [
      { id: 1, names: ["Raptor", "ラプター", "猛禽级"] },
      { id: 2, names: ["Loki"] },
      { id: 3, names: ["Caracal Navy Issue"] },
      { id: 4, names: ["Raven"] },
    ],
  ),
);
const names = new Set([
  "some pilot",
  "other guy",
  "mira",
  "raven of dawn",
  "old raptor hand",
  "1dq",
]);
const time = new Date("2026-01-02T03:04:05Z");
const message = (text: string, speaker = "Scout One") => ({ time, speaker, text });
const read = (text: string) => interpreter.interpret(message(text), names);

const nothing: IntelReport = {
  time,
  systemId: AB,
  gateSystemId: null,
  status: "sighting",
  pilots: [],
  shipTypeIds: [],
  count: null,
  notes: [],
};
const report = (part: Partial<IntelReport>) => ({
  kind: "report",
  report: { ...nothing, ...part },
});

describe("IntelInterpreter with links pasted from the game", () => {
  it("reads the ships after the pilots, with their trailing marks", () => {
    const pasted = new IntelInterpreter(
      createIntelDictionary(
        [{ id: AB, name: "AB-123" }],
        [
          { id: 585, names: ["Slasher", "伐木者级"] },
          { id: 17718, names: ["Phantasm", "幽灵级"] },
        ],
      ),
    );
    const line = "AB-123*  Alpha One  Bravo Two  Charlie Three  伐木者级*  幽灵级*";

    expect(
      pasted.interpret(message(line), new Set(["alpha one", "bravo two", "charlie three"])),
    ).toMatchObject(
      report({ pilots: ["Alpha One", "Bravo Two", "Charlie Three"], shipTypeIds: [585, 17718] }),
    );
  });
});

describe("IntelInterpreter.interpret", () => {
  it.each<[string, Partial<IntelReport>]>([
    ["AB-123  Some Pilot", { pilots: ["Some Pilot"] }],
    ["Some Pilot  AB-123", { pilots: ["Some Pilot"] }],
    ["AB-123* Some Pilot Other Guy", { pilots: ["Some Pilot", "Other Guy"] }],
    ["ab-123 clr", { status: "clear" }],
    ["AB-123 no, clr", { status: "clear" }],
    ["AB-123 not in local, clr", { status: "clear" }],
    ["AB-123 not clear", {}],
    ["AB-123 not clr yet", {}],
    ["AB-123 NOT  Clear.", {}],
    ["AB-123 isnt clear", {}],
    ["AB-123 isn't clr", {}],
    ["AB-123 isn’t yet clear", {}],
    ["AB-123 not yet clr", {}],
    ["AB-123 not sure if clear", {}],
    ["AB-123 no clr", {}],
    ["AB-123 not clr, nv", { status: "notVisible" }],
    ["AB-123  Some Pilot not clr", { pilots: ["Some Pilot"] }],
    ["AB-123 Clear.", { status: "clear" }],
    ["AB-123  Some Pilot nv", { pilots: ["Some Pilot"], status: "notVisible" }],
    ["Some Pilot  AB-123 n/v", { pilots: ["Some Pilot"], status: "notVisible" }],
    ["AB-123 no visual", { status: "notVisible" }],
    ["AB-123  Some Pilot  = nv", { pilots: ["Some Pilot"], status: "notVisible" }],
    ["AB-123 Mira +3", { pilots: ["Mira"], count: 3 }],
    ["AB-123 +12", { count: 12 }],
    ["AB-123 10+", { count: 10 }],
    ["AB-123 x 6", { count: 6 }],
    ["AB-123* + 9", { count: 9 }],
    ["AB-123 8 +", { count: 8 }],
    ["AB-123  Sisters Combat Scanner Probe*", {}],
    ["AB-123 Mira+2", { pilots: ["Mira"], count: 2 }],
    ["AB-123  Some Pilot  Raptor*", { pilots: ["Some Pilot"], shipTypeIds: [1] }],
    ["AB-123  Some Pilot (猛禽级*)", { pilots: ["Some Pilot"], shipTypeIds: [1] }],
    ["AB-123 ラプター  caracal navy issue", { shipTypeIds: [1, 3] }],
    ["AB-123 Loki x3", { shipTypeIds: [2, 2, 2] }],
    ["AB-123 +4 2x Raptor / Loki", { shipTypeIds: [1, 1, 2], count: 4 }],
    ["AB-123 Raptors", { shipTypeIds: [1] }],
    ["AB-123 https://dscan.info/v/0123abcd", {}],
    ["AB-123  Some Pilothttps://zkillboard.com/kill/1/", { pilots: ["Some Pilot"] }],
    ["AB-123 spike, bubble and camp", { notes: ["spike", "bubble", "camp"] }],
    ["AB-123 gate camp", { notes: ["gate", "camp"] }],
    ["AB-123 Mira on CD-456 gate", { pilots: ["Mira"], gateSystemId: CD, notes: ["gate"] }],
    ["CD-456 gate  AB-123 Loki", { shipTypeIds: [2], gateSystemId: CD, notes: ["gate"] }],
    [
      "on CD-456 gate  Loki",
      { systemId: null, gateSystemId: CD, shipTypeIds: [2], notes: ["gate"] },
    ],
    ["AB-123 jumping to CD-456", {}],
  ])("reads %j", (text, part) => {
    expect(read(text)).toEqual(report(part));
  });

  it("looks a whole segment up before the words in it", () => {
    expect(read("AB-123  Raven of Dawn  Old Raptor Hand")).toEqual(
      report({ pilots: ["Raven of Dawn", "Old Raptor Hand"] }),
    );
    expect(read("Old Sample Star  Loki")).toEqual(
      report({ systemId: toSystemId(30000003), shipTypeIds: [2] }),
    );
  });

  it.each<[string, Partial<IntelReport>]>([
    ["clr", { status: "clear" }],
    ["clr now", { status: "clear" }],
    ["nv", { status: "notVisible" }],
    ["Raptor +2", { shipTypeIds: [1], count: 2 }],
  ])("reports %j without a system, to continue an earlier report", (text, part) => {
    expect(read(text)).toEqual(report({ systemId: null, ...part }));
  });

  it.each([
    "hello there",
    "not clr yet", // without a system, a denied clr says nothing
    "isn't clear",
    "cd4 clr", // a shortened system is not understood, so it must not clear another one
    "1DQ clr", // a shortened system that is also a character's name
    "Some Pilot  clr",
    "gate",
    "https://dscan.info/v/0123abcd",
  ])("takes %j for chat", (text) => {
    expect(read(text)).toEqual({ kind: "chat" });
  });

  it.each([
    ["AB-123 status?", "question"],
    ["AB-123 clr？", "question"],
    ["AB-123 status", "question"],
    ["Kill: Some Pilot (Raptor)", "killmail"],
    ["击杀：Some Pilot (猛禽级*)", "killmail"],
  ])("does not report %j", (text, kind) => {
    expect(read(text)).toEqual({ kind });
  });

  it("does not report the game's own lines", () => {
    const motd = message("AB-123  Some Pilot +3 nv", "EVE システム");

    expect(interpreter.interpret(motd, names)).toEqual({ kind: "system" });
  });
});

describe("IntelInterpreter.nameCandidates", () => {
  it("gives the phrases of up to three words that may be names", () => {
    expect(interpreter.nameCandidates(message("AB-123  Some Pilot nv +3"))).toEqual([
      "Some",
      "Some Pilot",
      "Pilot",
    ]);
  });

  it("keeps a whole segment that holds a system or a ship word", () => {
    const candidates = interpreter.nameCandidates(message("Raven of Dawn*"));

    expect(candidates).toContain("Raven of Dawn");
    expect(candidates).not.toContain("Raven"); // a ship, not asked about
    expect(candidates).not.toContain("of");
  });

  it("does not ask about a phrase with a system code", () => {
    expect(interpreter.nameCandidates(message("AB-123 spiking"))).toEqual(["spiking"]);
    expect(interpreter.nameCandidates(message("Old Sample Star Mira"))).toContain("Mira");
  });

  it("asks about nothing that cannot be a name", () => {
    expect(interpreter.nameCandidates(message("on AB-123 gate  Raptor  x3 -> go"))).toEqual([]);
    expect(interpreter.nameCandidates(message("Some Pilot status?"))).toEqual([]);
  });
});

describe("IntelInterpreter with intel words that are character names", () => {
  const words =
    "again anom cloaky fast home hostile hostiles interceptor moving station sun undock";

  it("never asks about them or takes them as a pilot", () => {
    for (const word of words.split(" ")) {
      expect(interpreter.nameCandidates(message(word))).toEqual([]);
      expect(interpreter.interpret(message(`AB-123  ${word}`), new Set([word]))).toEqual({
        kind: "report",
        report: nothing,
      });
    }
  });

  it("does not let one of them beside a clr without a system clear the last one", () => {
    expect(read("home clr")).toEqual({ kind: "chat" });
  });
});

describe("IntelInterpreter with hostile lines", () => {
  it("takes words that are on every object for plain words", () => {
    for (const word of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(read(`AB-123 ${word}`)).toEqual({ kind: "report", report: nothing });
      expect(interpreter.nameCandidates(message(word))).toEqual([word]);
    }
  });

  it("bounds the ships and people of one line", () => {
    const line = read(`AB-123 ${"Loki x999  ".repeat(80)}${"+999  ".repeat(20)}`);

    expect(line.kind === "report" && line.report.shipTypeIds).toHaveLength(REPORT_SHIPS_MAX);
    expect(line.kind === "report" && line.report.count).toBe(REPORT_COUNT_MAX);
  });
});
