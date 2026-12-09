import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import {
  createPilotProfile,
  isNpcCorporationId,
  NPC_CORP_ID_MAX,
  NPC_CORP_ID_MIN,
} from "./pilot-profile.entity";

describe("isNpcCorporationId", () => {
  it("recognizes the NPC corporation ID range 1000000..1999999", () => {
    expect(isNpcCorporationId(NPC_CORP_ID_MIN)).toBe(true);
    expect(isNpcCorporationId(1_000_167)).toBe(true);
    expect(isNpcCorporationId(NPC_CORP_ID_MAX)).toBe(true);
    expect(isNpcCorporationId(NPC_CORP_ID_MIN - 1)).toBe(false);
    expect(isNpcCorporationId(NPC_CORP_ID_MAX + 1)).toBe(false);
    expect(isNpcCorporationId(98_000_001)).toBe(false);
    expect(isNpcCorporationId(1_000_000.5)).toBe(false);
  });
});

describe("createPilotProfile", () => {
  it("creates a frozen PilotProfile with cloned birthday, trimmed name, and derived isNpcCorp", () => {
    const birthday = new Date("2020-05-01T00:00:00Z");
    const profile = createPilotProfile({
      characterId: 90000001,
      name: "  Test Pilot  ",
      corporationId: 1_000_167,
      allianceId: null,
      birthday,
      securityStatus: -4.2,
    });

    birthday.setUTCFullYear(1999);

    expect(profile).toEqual({
      characterId: toCharacterId(90000001),
      name: "Test Pilot",
      corporationId: 1_000_167,
      allianceId: null,
      birthday: new Date("2020-05-01T00:00:00Z"),
      securityStatus: -4.2,
      isNpcCorp: true,
    });
    expect(Object.isFrozen(profile)).toBe(true);
  });

  it("marks player corporations as isNpcCorp: false and accepts allianceId", () => {
    const profile = createPilotProfile({
      characterId: 90000002,
      name: "Fleet Pilot",
      corporationId: 98_000_001,
      allianceId: 99_000_001,
      birthday: new Date("2022-01-01T00:00:00Z"),
      securityStatus: 5,
    });

    expect(profile.isNpcCorp).toBe(false);
    expect(profile.allianceId).toBe(99_000_001);
  });

  it("rejects empty name, bad ids, invalid birthday, and out-of-range securityStatus", () => {
    const base = {
      characterId: 90000001,
      name: "Pilot",
      corporationId: 98_000_001,
      allianceId: null,
      birthday: new Date("2022-01-01T00:00:00Z"),
      securityStatus: 0,
    };

    expect(() => createPilotProfile({ ...base, characterId: 0 })).toThrow(RangeError);
    expect(() => createPilotProfile({ ...base, name: "   " })).toThrow(RangeError);
    expect(() => createPilotProfile({ ...base, corporationId: 0 })).toThrow(RangeError);
    expect(() => createPilotProfile({ ...base, allianceId: -1 })).toThrow(RangeError);
    expect(() => createPilotProfile({ ...base, birthday: new Date(Number.NaN) })).toThrow(
      RangeError,
    );
    expect(() => createPilotProfile({ ...base, securityStatus: -10.1 })).toThrow(RangeError);
    expect(() => createPilotProfile({ ...base, securityStatus: 10.1 })).toThrow(RangeError);
    expect(() => createPilotProfile({ ...base, securityStatus: Number.NaN })).toThrow(RangeError);
  });
});
