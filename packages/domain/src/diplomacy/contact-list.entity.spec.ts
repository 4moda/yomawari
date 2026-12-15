import { describe, expect, it } from "vitest";
import {
  createContactList,
  DuplicateContactError,
  standingOf,
  type ContactEntryInput,
} from "./contact-list.entity";

describe("createContactList", () => {
  it("builds a frozen list that keeps the order of the entries", () => {
    const list = createContactList("corporation", [
      { targetKind: "alliance", targetId: 7, standing: -5 },
      { targetKind: "character", targetId: 3, standing: 10 },
    ]);

    expect(list.source).toBe("corporation");
    expect(list.entries.map((e) => e.targetId)).toEqual([7, 3]);
    expect(Object.isFrozen(list)).toBe(true);
    expect(Object.isFrozen(list.entries)).toBe(true);
    expect(Object.isFrozen(list.entries[0])).toBe(true);
  });

  it("accepts an empty list", () => {
    expect(createContactList("character", []).entries).toEqual([]);
  });

  it("allows the same id for different target kinds", () => {
    const list = createContactList("alliance", [
      { targetKind: "character", targetId: 5, standing: 5 },
      { targetKind: "corporation", targetId: 5, standing: -5 },
    ]);

    expect(standingOf(list, "character", 5)).toBe(5);
    expect(standingOf(list, "corporation", 5)).toBe(-5);
  });

  it("rejects a repeated target kind and id", () => {
    const entries: ContactEntryInput[] = [
      { targetKind: "character", targetId: 5, standing: 5 },
      { targetKind: "character", targetId: 5, standing: -5 },
    ];

    expect(() => createContactList("character", entries)).toThrow(DuplicateContactError);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity])("rejects target id %s", (targetId) => {
    expect(() =>
      createContactList("character", [{ targetKind: "character", targetId, standing: 0 }]),
    ).toThrow(RangeError);
  });

  it.each([11, -10.5, Number.NaN])("rejects standing %s", (standing) => {
    expect(() =>
      createContactList("character", [{ targetKind: "character", targetId: 1, standing }]),
    ).toThrow(RangeError);
  });

  it("rejects an unknown target kind and an unknown source", () => {
    expect(() =>
      createContactList("character", [
        { targetKind: "faction" as "character", targetId: 1, standing: 0 },
      ]),
    ).toThrow(RangeError);
    expect(() => createContactList("faction" as "character", [])).toThrow(RangeError);
  });
});

describe("standingOf", () => {
  const list = createContactList("character", [
    { targetKind: "character", targetId: 1, standing: 0 },
    { targetKind: "alliance", targetId: 2, standing: -10 },
  ]);

  it("returns the standing, including 0", () => {
    expect(standingOf(list, "character", 1)).toBe(0);
    expect(standingOf(list, "alliance", 2)).toBe(-10);
  });

  it("returns null for a target that is not in the list", () => {
    expect(standingOf(list, "corporation", 1)).toBeNull();
    expect(standingOf(list, "character", 2)).toBeNull();
  });
});
