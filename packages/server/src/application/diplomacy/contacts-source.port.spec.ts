import { describe, expect, expectTypeOf, it } from "vitest";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import type { ViewerAffiliation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import {
  adoptContacts,
  CONTACTS_SOURCE_TOKEN,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
  type ContactsFetchResult,
  type ContactsSource,
  type FetchContactsInput,
} from "./contacts-source.port";

describe("ContactsSource", () => {
  it("defines the ESI contact scopes, port methods, and DI token", () => {
    expect(ESI_SCOPE_CHAR_CONTACTS).toBe("esi-characters.read_contacts.v1");
    expect(ESI_SCOPE_CORP_CONTACTS).toBe("esi-corporations.read_contacts.v1");
    expect(ESI_SCOPE_ALLIANCE_CONTACTS).toBe("esi-alliances.read_contacts.v1");
    expectTypeOf<ContactsSource["fetchAffiliation"]>().toEqualTypeOf<
      (characterId: CharacterId) => Promise<ViewerAffiliation>
    >();
    expectTypeOf<ContactsSource["fetchContacts"]>().toEqualTypeOf<
      (input: FetchContactsInput) => Promise<ContactsFetchResult>
    >();
    expect(typeof CONTACTS_SOURCE_TOKEN).toBe("symbol");
  });
});

describe("adoptContacts", () => {
  const charList = createContactList("character", [
    { targetKind: "character", targetId: 1001, standing: 5 },
  ]);
  const corpList = createContactList("corporation", [
    { targetKind: "corporation", targetId: 98000002, standing: -5 },
  ]);
  const allianceList = createContactList("alliance", [
    { targetKind: "alliance", targetId: 99000002, standing: 10 },
  ]);

  it("adopts all loaded lists including empty ones and notRequested sources", () => {
    const emptyChar = createContactList("character", []);
    expect(
      adoptContacts({
        character: { status: "loaded", list: emptyChar },
        corporation: { status: "notRequested" },
        alliance: { status: "loaded", list: allianceList },
      }),
    ).toEqual({
      accepted: true,
      lists: [emptyChar, allianceList],
      personalized: true,
    });

    expect(
      adoptContacts({
        character: { status: "notRequested" },
        corporation: { status: "notRequested" },
        alliance: { status: "notRequested" },
      }),
    ).toEqual({
      accepted: true,
      lists: [],
      personalized: true,
    });
  });

  it("omits forbidden corporation and alliance lists while keeping personalization", () => {
    expect(
      adoptContacts({
        character: { status: "loaded", list: charList },
        corporation: { status: "forbidden" },
        alliance: { status: "forbidden" },
      }),
    ).toEqual({
      accepted: true,
      lists: [charList],
      personalized: true,
    });
  });

  it("rejects all contacts when personal contacts are forbidden", () => {
    expect(
      adoptContacts({
        character: { status: "forbidden" },
        corporation: { status: "loaded", list: corpList },
        alliance: { status: "loaded", list: allianceList },
      }),
    ).toEqual({
      accepted: false,
      lists: [],
      personalized: false,
      reason: "Personal contacts were forbidden",
    });
  });
});
