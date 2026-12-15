import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter, type OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import {
  DEFAULT_GANG_MEMORY_WINDOW_MS,
  DEFAULT_GANG_POLICY,
} from "@yomawari/domain/threat/gang-policy.value";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
  type SystemNameLookup,
} from "./gang-kill-source.port";
import {
  GANG_FRIEND_SOURCE_TOKEN,
  type GangFriendSource,
  type GangViewer,
} from "./gang-friend-source.port";
import { GANG_INTEL_SOURCE_TOKEN, type GangIntelSource } from "./gang-intel-source.port";
import { GANG_SHIP_SOURCE_TOKEN, type GangShipSource } from "./gang-ship-source.port";
import { GET_ACTIVE_GANGS_USECASE_TOKEN, GetActiveGangsUseCase } from "./get-active-gangs.usecase";

const NOW = new Date("2026-12-08T12:00:00Z");
const ONE_HOUR_AGO = new Date("2026-12-08T11:00:00Z");
const JITA = toSystemId(30000142);

const systemNames: SystemNameLookup = {
  findSystemName: (id) => (id === JITA ? "Jita" : null),
};

const INTERDICTOR = 22456;
const CYNO_SHIP = 33;
const UNKNOWN_TYPE = 999;
const ships: GangShipSource = {
  resolveShipGroups: () =>
    Promise.resolve(
      new Map([
        [INTERDICTOR, 541],
        [CYNO_SHIP, 1],
      ]),
    ),
  roleOfShipGroup: (groupId) => (groupId === 541 ? "interdictor" : "cyno"),
};
const attacker = (characterId: number, shipTypeId: number) => ({
  characterId: toCharacterId(characterId),
  corporationId: 98_000_001,
  allianceId: null,
  shipTypeId,
});
const noIntel: GangIntelSource = { fetchIntel: () => Promise.resolve([]) };
/** Character 30 is a friend of anyone who is logged in. */
const friends = (personalized = true): GangFriendSource => ({
  friendsOf: (viewer) =>
    Promise.resolve({
      relationOf: ({ characterId }) =>
        viewer !== null && characterId === 30 ? "friendly" : "neutral",
      personalized: viewer !== null && personalized,
    }),
});
const viewer = (characterId: number): GangViewer => ({
  characterId: toCharacterId(characterId),
  accessToken: "token",
  scopes: [],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GetActiveGangsUseCase", () => {
  it("detects active gangs and attaches system names and confidence", async () => {
    const fetchKills = vi.fn<GangKillSource["fetchKills"]>(() =>
      Promise.resolve([
        {
          systemId: JITA,
          occurredAt: ONE_HOUR_AGO,
          attackers: [
            attacker(10, INTERDICTOR),
            attacker(20, CYNO_SHIP),
            attacker(30, UNKNOWN_TYPE),
          ],
        },
      ]),
    );
    const resolveShipGroups = vi.fn<GangShipSource["resolveShipGroups"]>((ids) =>
      ships.resolveShipGroups(ids),
    );

    const useCase = new GetActiveGangsUseCase(
      { fetchKills },
      { ...ships, resolveShipGroups },
      systemNames,
      noIntel,
      friends(),
      DEFAULT_GANG_POLICY,
      () => NOW,
    );
    const result = await useCase.execute(null);

    expect(resolveShipGroups).toHaveBeenCalledWith([INTERDICTOR, CYNO_SHIP, UNKNOWN_TYPE]);
    expect(fetchKills).toHaveBeenCalledWith(
      new Date(NOW.getTime() - DEFAULT_GANG_MEMORY_WINDOW_MS),
    );
    expect(result).toEqual({
      gangs: [
        {
          id: "gang-10",
          members: [toCharacterId(10), toCharacterId(20), toCharacterId(30)],
          memberCount: 3,
          lastSystemId: JITA,
          lastSystemName: "Jita",
          lastSeenAt: ONE_HOUR_AGO,
          lastSource: "killmail",
          capabilities: ["interdictor", "cyno"],
          confidence: 0.5,
          sightings: [
            {
              systemId: JITA,
              systemName: "Jita",
              observedAt: ONE_HOUR_AGO,
              source: "killmail",
            },
          ],
        },
      ],
      observedAt: NOW,
    });
  });

  it("rejects when the kill source fails, rather than reporting no gangs", async () => {
    const useCase = new GetActiveGangsUseCase(
      { fetchKills: () => Promise.reject(new Error("zKillboard 503")) },
      ships,
      systemNames,
      noIntel,
      friends(),
      DEFAULT_GANG_POLICY,
      () => NOW,
    );

    await expect(useCase.execute(null)).rejects.toThrow("zKillboard 503");
  });

  describe("with intel", () => {
    const RECENT = new Date(NOW.getTime() - 60_000);
    const OTHER = toSystemId(30000144);
    const owner = ownerIdForCharacter(toCharacterId(1));
    const sighting = (...ids: number[]) => ({
      systemId: OTHER,
      observedAt: RECENT,
      pilots: ids.map((id) => ({
        characterId: toCharacterId(id),
        corporationId: 98_000_001,
        allianceId: null,
        oneWordName: false,
      })),
      shipTypeIds: [],
      count: null,
    });
    const kills: GangKillSource = {
      fetchKills: () =>
        Promise.resolve([
          {
            systemId: JITA,
            occurredAt: ONE_HOUR_AGO,
            attackers: [10, 20, 30].map((id) => attacker(id, UNKNOWN_TYPE)),
          },
        ]),
    };
    // Only character 1 has intel: it names a member of the kill and two more, and a friend.
    const fetchIntel = vi.fn<GangIntelSource["fetchIntel"]>((ownerId: OwnerId) =>
      Promise.resolve(ownerId === owner ? [sighting(10, 40, 50, 30, 1)] : []),
    );
    const useCase = (personalized = true) =>
      new GetActiveGangsUseCase(
        kills,
        ships,
        systemNames,
        { fetchIntel },
        friends(personalized),
        DEFAULT_GANG_POLICY,
        () => NOW,
      );

    it("adds the owner's sightings, never with friends or the owner as members", async () => {
      const { gangs } = await useCase().execute(viewer(1));

      expect(gangs).toHaveLength(1);
      expect(gangs[0]).toMatchObject({
        members: [10, 20, 40, 50],
        lastSystemId: OTHER,
        lastSource: "intel",
      });
    });

    it("never gives an owner's intel to another viewer or to nobody", async () => {
      fetchIntel.mockClear();
      const shared = useCase();
      await shared.execute(viewer(1));

      const other = await shared.execute(viewer(2));
      const anonymous = await shared.execute(null);

      expect(fetchIntel.mock.calls.map(([ownerId]) => ownerId)).toEqual([
        owner,
        ownerIdForCharacter(toCharacterId(2)),
      ]);
      // Without a login there are no friends: the three of the kill are a gang, from kills only.
      expect(anonymous.gangs[0]).toMatchObject({ members: [10, 20, 30], lastSource: "killmail" });
      // For the other viewer the friend is gone, which leaves too few pilots for a gang.
      expect(other.gangs).toEqual([]);
    });

    /** A sighting whose pilots' names are one word for the ids in `words`. */
    const named = (words: readonly number[], ...ids: number[]) => {
      const seen = sighting(...ids);
      return {
        ...seen,
        pilots: seen.pilots.map((p) => ({ ...p, oneWordName: words.includes(p.characterId) })),
      };
    };
    const gangsOf = async (killed: readonly number[][], intel: ReturnType<typeof sighting>[]) => {
      const result = await new GetActiveGangsUseCase(
        {
          fetchKills: () =>
            Promise.resolve(
              killed.map((ids) => ({
                systemId: JITA,
                occurredAt: ONE_HOUR_AGO,
                attackers: ids.map((id) => attacker(id, UNKNOWN_TYPE)),
              })),
            ),
        },
        ships,
        systemNames,
        { fetchIntel: () => Promise.resolve(intel) },
        friends(),
        DEFAULT_GANG_POLICY,
        () => NOW,
      ).execute(viewer(1));
      return result.gangs;
    };

    it("makes no gang out of words taken for characters", async () => {
      expect(await gangsOf([], [named([60, 61, 62], 60, 61, 62)])).toEqual([]);
    });

    it("does not join two gangs through a word taken for a character", async () => {
      const gangs = await gangsOf(
        [
          [10, 11, 12],
          [20, 21, 22],
        ],
        [named([99], 10, 99), named([99], 20, 99)],
      );

      expect(gangs.map((gang) => gang.members)).toEqual([
        [10, 11, 12],
        [20, 21, 22],
      ]);
    });

    it("still sights a gang by the one-word name of a member from killmails", async () => {
      const gangs = await gangsOf([[10, 11, 12]], [named([10], 10)]);

      expect(gangs[0]).toMatchObject({ lastSystemId: OTHER, lastSource: "intel" });
    });

    it("does not use intel when the viewer's contacts cannot be read", async () => {
      fetchIntel.mockClear();

      await useCase(false).execute(viewer(1));

      expect(fetchIntel).not.toHaveBeenCalled();
    });
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(GANG_KILL_SOURCE_TOKEN, {
      useValue: { fetchKills: () => Promise.resolve([]) },
    });
    container.register(GANG_SHIP_SOURCE_TOKEN, { useValue: ships });
    container.register(GANG_INTEL_SOURCE_TOKEN, { useValue: noIntel });
    container.register(GANG_FRIEND_SOURCE_TOKEN, { useValue: friends() });
    container.register(THREAT_SYSTEM_NAME_LOOKUP_TOKEN, { useValue: systemNames });
    container.register(GET_ACTIVE_GANGS_USECASE_TOKEN, { useClass: GetActiveGangsUseCase });

    expect(container.resolve(GET_ACTIVE_GANGS_USECASE_TOKEN)).toBeInstanceOf(GetActiveGangsUseCase);
  });
});
