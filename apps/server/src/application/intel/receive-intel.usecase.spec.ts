import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { createIntelDictionary } from "@yomawari/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/domain/intel/intel-interpreter.service";
import type { PlacedReport } from "@yomawari/domain/intel/intel-report.value";
import type { CharacterNameSource } from "./character-name-source.port";
import type { IntelReportRepository } from "./intel-report-repository.port";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";
import { ReceiveIntelUseCase, type ChannelMessage } from "./receive-intel.usecase";

const AB = toSystemId(30000001);
const CD = toSystemId(30000002);
const owner = ownerIdForCharacter(toCharacterId(1));
const interpreter = new IntelInterpreter(
  createIntelDictionary(
    [
      { id: AB, name: "AB-123" },
      { id: CD, name: "CD-456" },
    ],
    [{ id: 2, names: ["Loki"] }],
  ),
);

// Every line and name here is made up.
const message = (
  text: string,
  second: number,
  speaker = "Scout One",
  channel = "Sample Intel",
): ChannelMessage => ({
  channel,
  speaker,
  text,
  time: new Date(Date.parse("2026-01-02T03:00:00Z") + second * 1000),
});

const noNames: CharacterNameSource["resolveCharacters"] = () => Promise.resolve(new Map());

function memoryReports(): IntelReportRepository {
  const owners = new Map<string, readonly KeptReport[]>();
  return {
    get: (ownerId) => Promise.resolve(owners.get(ownerId) ?? []),
    put: (ownerId, reports) => {
      owners.set(ownerId, reports);
      return Promise.resolve();
    },
  };
}

function setup(resolveCharacters = noNames, reports = memoryReports()) {
  const latest = new Map<string, PlacedReport>();
  return new ReceiveIntelUseCase(
    interpreter,
    {
      get: (...key) => Promise.resolve(latest.get(key.join("/")) ?? null),
      put: (ownerId, channel, speaker, report) => {
        latest.set([ownerId, channel, speaker].join("/"), report);
        return Promise.resolve();
      },
    },
    { resolveCharacters },
    reports,
    () => new Date("2026-01-02T03:05:00Z"),
  );
}

const somePilot = new Map([["some pilot", { id: toCharacterId(2), name: "Some Pilot" }]]);

const summary = (reports: readonly PlacedReport[]) =>
  reports.map((r) => [r.systemId, r.status, r.shipTypeIds.length, r.count]);

describe("ReceiveIntelUseCase", () => {
  it("joins the speaker's following lines, also from a later request", async () => {
    const useCase = setup();

    await useCase.execute(owner, [message("AB-123 +2", 0)]);
    const reports = await useCase.execute(owner, [message("Loki nv", 30), message("clr", 90)]);

    expect(summary(reports)).toEqual([
      [AB, "notVisible", 1, 2],
      [AB, "clear", 0, null],
    ]);
  });

  it("does not join another speaker's or channel's line, or chatter", async () => {
    const useCase = setup();

    const reports = await useCase.execute(owner, [
      message("AB-123 +2", 0),
      message("Loki", 10, "Scout Two"),
      message("Loki", 10, "Scout One", "Other Intel"),
      message("hello there", 20),
    ]);

    expect(summary(reports)).toEqual([[AB, "sighting", 0, 2]]);
  });

  it("keeps the newer report when an older line arrives late", async () => {
    const useCase = setup();

    await useCase.execute(owner, [message("CD-456 +1", 100)]);
    await useCase.execute(owner, [message("AB-123 +2", 10)]);
    const reports = await useCase.execute(owner, [message("Loki", 120)]);

    expect(summary(reports)).toEqual([[CD, "sighting", 1, 1]]);
  });

  it("asks once for the names of all the lines, and puts the found ones in the reports", async () => {
    const resolve = vi.fn<CharacterNameSource["resolveCharacters"]>(() =>
      Promise.resolve(somePilot),
    );
    const useCase = setup(resolve);

    const reports = await useCase.execute(owner, [
      message("AB-123  Some Pilot", 0),
      message("CD-456  Nobody Known", 10, "Scout Two"),
    ]);

    expect(reports.map((r) => r.pilots)).toEqual([[{ id: 2, name: "Some Pilot" }], []]);
    expect(resolve).toHaveBeenCalledOnce();
    // The newest line's candidates come first.
    const asked = resolve.mock.calls[0]?.[0] ?? [];
    expect(asked.indexOf("Nobody Known")).toBeGreaterThanOrEqual(0);
    expect(asked.indexOf("Nobody Known")).toBeLessThan(asked.indexOf("Some Pilot"));
  });

  it("reads an owner's calls in their order, however long the names take", async () => {
    const answers: (() => void)[] = [];
    const useCase = setup(
      () =>
        new Promise((resolve) => {
          answers.push(() => {
            resolve(new Map());
          });
        }),
    );

    const first = useCase.execute(owner, [message("AB-123 +2", 0)]);
    const second = useCase.execute(owner, [message("Loki", 10)]);
    // The second call's names come first; its line still waits for the line it continues.
    answers[1]?.();
    answers[0]?.();

    await first;
    expect(summary(await second)).toEqual([[AB, "sighting", 1, 2]]);
  });

  it("goes on after a call that failed", async () => {
    let failures = 1;
    const useCase = setup(() =>
      failures-- > 0 ? Promise.reject(new Error("broken")) : Promise.resolve(new Map()),
    );

    const first = useCase.execute(owner, [message("AB-123 +2", 0)]);
    const second = useCase.execute(owner, [message("AB-123 +3", 10)]);

    await expect(first).rejects.toThrow("broken");
    expect(summary(await second)).toEqual([[AB, "sighting", 0, 3]]);
  });

  it("keeps the owner's reports: a continued one once, and nothing cleared", async () => {
    const reports = memoryReports();
    const useCase = setup(noNames, reports);
    const kept = async () => summary((await reports.get(owner)).map((k) => k.report));

    await useCase.execute(owner, [message("AB-123 +2", 0), message("CD-456 +1", 10, "Scout Two")]);
    await useCase.execute(owner, [message("Loki", 20)]);
    expect(await kept()).toEqual([
      [CD, "sighting", 0, 1],
      [AB, "sighting", 1, 2],
    ]);

    await useCase.execute(owner, [message("AB-123 clr", 30, "Scout Two")]);
    expect(await kept()).toEqual([
      [CD, "sighting", 0, 1],
      [AB, "clear", 0, null],
    ]);
  });

  it("does not add to a report that another speaker's clr removed", async () => {
    const reports = memoryReports();
    const useCase = setup(noNames, reports);

    await useCase.execute(owner, [
      message("AB-123 +2", 0),
      message("AB-123 clr", 20, "Scout Two"),
      message("Loki", 30),
      message("Loki", 40),
    ]);

    expect(summary((await reports.get(owner)).map((k) => k.report))).toEqual([
      [AB, "clear", 0, null],
    ]);
  });
});
