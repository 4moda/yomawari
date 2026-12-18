import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { ContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import type { ViewerAffiliation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";

/** ESI scopes for reading personal, corporation and alliance contacts. */
export const ESI_SCOPE_CHAR_CONTACTS = "esi-characters.read_contacts.v1";
export const ESI_SCOPE_CORP_CONTACTS = "esi-corporations.read_contacts.v1";
export const ESI_SCOPE_ALLIANCE_CONTACTS = "esi-alliances.read_contacts.v1";

/** Inputs needed to fetch every consented contact list of a logged-in character. */
export interface FetchContactsInput {
  readonly characterId: CharacterId;
  readonly affiliation: ViewerAffiliation;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

/** Reads a character's affiliation and consented contact lists from an external source (ESI). */
export interface ContactsSource {
  fetchAffiliation(characterId: CharacterId): Promise<ViewerAffiliation>;
  fetchContacts(input: FetchContactsInput): Promise<readonly ContactList[]>;
}

export const CONTACTS_SOURCE_TOKEN = createToken<ContactsSource>("diplomacy.ContactsSource");
