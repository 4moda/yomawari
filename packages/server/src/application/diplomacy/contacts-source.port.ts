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

/** Per-source outcome from a contacts source, free of transport/HTTP details. */
export type ContactSourceOutcome =
  | { readonly status: "loaded"; readonly list: ContactList }
  | { readonly status: "notRequested" }
  | { readonly status: "forbidden" };

/** Outcomes for each contact source of the viewer. */
export interface ContactsFetchResult {
  readonly character: ContactSourceOutcome;
  readonly corporation: ContactSourceOutcome;
  readonly alliance: ContactSourceOutcome;
}

export type ContactsAdoption =
  | {
      readonly accepted: true;
      readonly lists: readonly ContactList[];
      readonly personalized: true;
    }
  | {
      readonly accepted: false;
      readonly lists: readonly [];
      readonly personalized: false;
      readonly reason: string;
    };

const EMPTY_CONTACT_LISTS: readonly [] = Object.freeze([]);

/**
 * Applies the partial-contacts adoption policy:
 * - Personal contacts (`character`) failing authorization cannot be personalized and discard all
 *   contact lists (`accepted: false`, `personalized: false`).
 * - Corporation and alliance authorization errors are tolerated and omitted from `lists`, keeping
 *   the remaining loaded lists (`accepted: true`, `personalized: true`).
 * - `notRequested` sources and empty loaded lists are valid (`accepted: true`, `personalized: true`).
 */
export function adoptContacts(result: ContactsFetchResult): ContactsAdoption {
  if (result.character.status === "forbidden") {
    return {
      accepted: false,
      lists: EMPTY_CONTACT_LISTS,
      personalized: false,
      reason: "Personal contacts were forbidden",
    };
  }
  const lists: ContactList[] = [];
  for (const outcome of [result.character, result.corporation, result.alliance]) {
    if (outcome.status === "loaded") {
      lists.push(outcome.list);
    }
  }
  return {
    accepted: true,
    lists: Object.freeze(lists),
    personalized: true,
  };
}

/** Reads a character's affiliation and consented contact lists from an external source (ESI). */
export interface ContactsSource {
  fetchAffiliation(characterId: CharacterId): Promise<ViewerAffiliation>;
  fetchContacts(input: FetchContactsInput): Promise<ContactsFetchResult>;
}

export const CONTACTS_SOURCE_TOKEN = createToken<ContactsSource>("diplomacy.ContactsSource");
