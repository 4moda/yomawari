import { apiError } from "@yomawari/shared/api-error";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_REFERENCE_DATA_TOKEN,
  type GetReferenceDataUseCase,
} from "../../application/diplomacy/get-reference-data.usecase";

@injectable()
export class ReferenceDataController {
  constructor(@inject(GET_REFERENCE_DATA_TOKEN) private readonly data: GetReferenceDataUseCase) {}

  async profilesByName(names: readonly string[]) {
    if (
      names.length < 1 ||
      names.length > 50 ||
      names.some((name) => name.trim().length === 0 || name.length > 37)
    ) {
      return apiError("badRequest", "Provide 1 to 50 character names");
    }
    try {
      return { pilotProfiles: await this.data.profilesByName(names) };
    } catch {
      return apiError("unavailable", "Character data is temporarily unavailable");
    }
  }

  async profile(id: number) {
    try {
      const profile = await this.data.profile(toCharacterId(id));
      return profile === null ? apiError("notFound", "Character not found") : profile;
    } catch {
      return apiError("unavailable", "Character data is temporarily unavailable");
    }
  }

  async contacts(auth: {
    characterId: ReturnType<typeof toCharacterId>;
    accessToken: string;
    scopes: readonly string[];
  }) {
    try {
      return { contactLists: await this.data.contactLists(auth) };
    } catch {
      return apiError("unavailable", "Contacts are temporarily unavailable");
    }
  }

  async alliances(ids: readonly number[]) {
    try {
      return { alliances: await this.data.allianceNames(ids) };
    } catch {
      return apiError("unavailable", "Alliance data is temporarily unavailable");
    }
  }

  async sovereignties() {
    try {
      return { sovereignties: await this.data.sovereignties() };
    } catch {
      return apiError("unavailable", "Sovereignty data is temporarily unavailable");
    }
  }
}

export const REFERENCE_DATA_CONTROLLER_TOKEN = createToken<ReferenceDataController>(
  "diplomacy.ReferenceDataController",
);
