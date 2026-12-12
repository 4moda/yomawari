import { describe, expect, it } from "vitest";
import { createContactList, type ContactEntryInput, type ContactList } from "./contact-list.entity";
import { createSovereignty } from "./sovereignty.entity";
import {
  resolveRelation,
  resolveSovereigntyRelation,
  type ViewerAffiliation,
} from "./standing-resolver.service";
import type { StandingSource } from "./standing.value";

const viewer: ViewerAffiliation = { corporationId: 98000100, allianceId: 200 };
const noAffiliation: ViewerAffiliation = { corporationId: null, allianceId: null };

function list(source: StandingSource, ...entries: ContactEntryInput[]): ContactList {
  return createContactList(source, entries);
}

function contact(
  targetKind: ContactEntryInput["targetKind"],
  targetId: number,
  standing: number,
): ContactEntryInput {
  return { targetKind, targetId, standing };
}

describe("resolveRelation", () => {
  describe("own corporation and alliance", () => {
    it("are friendly with no contacts", () => {
      expect(resolveRelation(viewer, [], { corporationId: 98000100 })).toBe("friendly");
      expect(resolveRelation(viewer, [], { allianceId: 200 })).toBe("friendly");
    });

    it("are friendly against a hostile or zero standing", () => {
      const contacts = [
        list("character", contact("corporation", 100, -10), contact("alliance", 200, 0)),
        list("alliance", contact("character", 1, -10)),
      ];

      expect(resolveRelation(viewer, contacts, { corporationId: 98000100 })).toBe("friendly");
      expect(resolveRelation(viewer, contacts, { allianceId: 200 })).toBe("friendly");
    });

    it("beat a hostile standing of the target's character", () => {
      const contacts = [list("character", contact("character", 1, -10))];

      expect(resolveRelation(viewer, contacts, { characterId: 1, corporationId: 98000100 })).toBe(
        "friendly",
      );
    });

    it("are not matched when the viewer has none", () => {
      expect(resolveRelation(noAffiliation, [], { corporationId: 98000100, allianceId: 200 })).toBe(
        "neutral",
      );
      expect(resolveRelation(noAffiliation, [], { corporationId: null, allianceId: null })).toBe(
        "neutral",
      );
    });

    it("are not mixed up: a corporation id is not an alliance id", () => {
      expect(resolveRelation(viewer, [], { allianceId: 100 })).toBe("neutral");
      expect(resolveRelation(viewer, [], { corporationId: 200 })).toBe("neutral");
    });
  });

  describe("standing to relation", () => {
    it.each([
      [5, "friendly"],
      [0.5, "friendly"],
      [0, "neutral"],
      [-0.5, "hostile"],
      [-10, "hostile"],
    ] as const)("standing %s is %s", (standing, relation) => {
      const contacts = [list("character", contact("character", 1, standing))];

      expect(resolveRelation(viewer, contacts, { characterId: 1 })).toBe(relation);
    });
  });

  describe("nothing found", () => {
    it("is neutral without contacts", () => {
      expect(resolveRelation(viewer, [], { characterId: 1, corporationId: 2, allianceId: 3 })).toBe(
        "neutral",
      );
    });

    it("is neutral with empty lists, an empty target or other targets", () => {
      const contacts = [list("character"), list("corporation", contact("character", 9, -5))];

      expect(resolveRelation(viewer, contacts, { characterId: 1 })).toBe("neutral");
      expect(resolveRelation(viewer, contacts, {})).toBe("neutral");
      expect(resolveRelation(viewer, contacts, { characterId: null, corporationId: null })).toBe(
        "neutral",
      );
    });

    it("does not match the same id of another target kind", () => {
      const contacts = [list("character", contact("corporation", 1, -5))];

      expect(resolveRelation(viewer, contacts, { characterId: 1 })).toBe("neutral");
      expect(resolveRelation(viewer, contacts, { allianceId: 1 })).toBe("neutral");
    });
  });

  describe("target priority: character, corporation, alliance", () => {
    const target = { characterId: 1, corporationId: 2, allianceId: 3 };

    it("uses the character before the corporation and the alliance", () => {
      const contacts = [
        list(
          "character",
          contact("alliance", 3, 10),
          contact("corporation", 2, 10),
          contact("character", 1, -10),
        ),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("hostile");
    });

    it("uses the corporation before the alliance", () => {
      const contacts = [
        list("character", contact("alliance", 3, 10), contact("corporation", 2, -1)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("hostile");
    });

    it("falls back to the alliance", () => {
      const contacts = [list("alliance", contact("alliance", 3, 5))];

      expect(resolveRelation(viewer, contacts, target)).toBe("friendly");
    });

    it("lets a neutral (0) character standing win over a hostile corporation", () => {
      const contacts = [
        list("character", contact("character", 1, 0), contact("corporation", 2, -10)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("neutral");
    });

    it("lets a character in any source win over a corporation in any source", () => {
      const contacts = [
        list("character", contact("corporation", 2, -10)),
        list("alliance", contact("character", 1, 10)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("friendly");
    });
  });

  describe("source priority: character, corporation, alliance", () => {
    const target = { corporationId: 2 };

    it("lets the personal list override the corporation list", () => {
      const contacts = [
        list("corporation", contact("corporation", 2, 10)),
        list("character", contact("corporation", 2, -10)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("hostile");
    });

    it("lets the corporation list override the alliance list", () => {
      const contacts = [
        list("alliance", contact("corporation", 2, 10)),
        list("corporation", contact("corporation", 2, -10)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("hostile");
    });

    it("falls through to the alliance list when the others lack the target", () => {
      const contacts = [
        list("character", contact("corporation", 9, -10)),
        list("corporation"),
        list("alliance", contact("corporation", 2, 3)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("friendly");
    });

    it("does not depend on the order of the lists", () => {
      const alliance = list("alliance", contact("corporation", 2, 10));
      const corporation = list("corporation", contact("corporation", 2, 5));
      const character = list("character", contact("corporation", 2, -5));

      for (const contacts of [
        [alliance, corporation, character],
        [character, corporation, alliance],
        [corporation, character, alliance],
      ]) {
        expect(resolveRelation(viewer, contacts, target)).toBe("hostile");
      }
    });

    it("takes the first of two lists from the same source", () => {
      const contacts = [
        list("corporation", contact("corporation", 2, -1)),
        list("corporation", contact("corporation", 2, 1)),
      ];

      expect(resolveRelation(viewer, contacts, target)).toBe("hostile");
    });
  });
});

describe("resolveSovereigntyRelation", () => {
  const system = 30000142;
  const none = { systemId: system, allianceId: null, corporationId: null, factionId: null };

  it("is friendly for the viewer's own alliance or corporation", () => {
    const own = [list("character", contact("alliance", 200, -10))];

    expect(
      resolveSovereigntyRelation(viewer, own, createSovereignty({ ...none, allianceId: 200 })),
    ).toBe("friendly");
    expect(
      resolveSovereigntyRelation(
        viewer,
        own,
        createSovereignty({ ...none, corporationId: 98000100 }),
      ),
    ).toBe("friendly");
  });

  it("resolves an alliance-only holder by the alliance", () => {
    const contacts = [list("corporation", contact("alliance", 7, -5))];

    expect(
      resolveSovereigntyRelation(viewer, contacts, createSovereignty({ ...none, allianceId: 7 })),
    ).toBe("hostile");
  });

  it("resolves a corporation-only holder by the corporation", () => {
    const contacts = [list("alliance", contact("corporation", 8, 5))];

    expect(
      resolveSovereigntyRelation(
        viewer,
        contacts,
        createSovereignty({ ...none, corporationId: 8 }),
      ),
    ).toBe("friendly");
  });

  it("prefers the corporation over the alliance when both are set", () => {
    const contacts = [list("character", contact("corporation", 8, -5), contact("alliance", 7, 5))];
    const sovereignty = createSovereignty({ ...none, allianceId: 7, corporationId: 8 });

    expect(resolveSovereigntyRelation(viewer, contacts, sovereignty)).toBe("hostile");
  });

  it("falls back to the alliance when the corporation is not a contact", () => {
    const contacts = [list("character", contact("alliance", 7, 5))];
    const sovereignty = createSovereignty({ ...none, allianceId: 7, corporationId: 8 });

    expect(resolveSovereigntyRelation(viewer, contacts, sovereignty)).toBe("friendly");
  });

  it("is neutral for a faction-only holder, even if the faction id is a contact id", () => {
    const contacts = [
      list(
        "character",
        contact("character", 500, -10),
        contact("corporation", 500, -10),
        contact("alliance", 500, -10),
      ),
    ];
    const sovereignty = createSovereignty({ ...none, factionId: 500 });

    expect(resolveSovereigntyRelation(viewer, contacts, sovereignty)).toBe("neutral");
  });

  it("is neutral without a holder", () => {
    expect(resolveSovereigntyRelation(viewer, [], createSovereignty(none))).toBe("neutral");
  });
});

describe("resolveRelation and NPC corporations", () => {
  it("does not take a member of one's own NPC corporation for a friend", () => {
    const newbie = { corporationId: 1000167, allianceId: null };

    expect(resolveRelation(newbie, [], { corporationId: 1000167 })).toBe("neutral");
  });
});
