import { describe, expect, expectTypeOf, it } from "vitest";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { ContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import type { ViewerAffiliation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import {
  CONTACTS_SOURCE_TOKEN,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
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
      (input: FetchContactsInput) => Promise<readonly ContactList[]>
    >();
    expect(typeof CONTACTS_SOURCE_TOKEN).toBe("symbol");
  });
});
