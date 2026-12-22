import { z } from "zod";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  AnsiblexSource,
  AnsiblexStructure,
} from "../../../application/cartography/ansiblex-source.port";
import { injectable } from "../../../di/injectable";
import { ESI_USER_AGENT } from "../../esi/esi-defaults.client";

/** Versioned ESI host (no `/latest`): requests pin `X-Compatibility-Date` below. */
const ESI_BASE = "https://esi.evetech.net";
const COMPATIBILITY_DATE = "2026-11-19";
/** Shared deadline across all requests of one `find()` call, overriding the per-request default. */
export const ESI_ANSIBLEX_TIMEOUT_MS = 20_000;
const ANSIBLEX_TYPE = 35841;
const BATCH_SIZE = 4;
const MAX_CANDIDATES = 1_000;
const id = z.number().int().positive();
const affiliationSchema = z.object({
  corporation_id: id,
  alliance_id: id.nullish(),
  error: z.never().optional(),
});
const sovereigntySchema = z
  .array(
    z.object({
      system_id: id,
      alliance_id: id.nullish(),
      error: z.never().optional(),
    }),
  )
  .nonempty();
// Only the requested category is valid. ESI can omit categories with no matches.
const searchSchema = z.strictObject({ structure: z.array(id).max(MAX_CANDIDATES).optional() });
const structureSchema = z.object({
  type_id: id,
  name: z.string().trim().min(1),
  solar_system_id: id,
  structure_id: id.optional(),
  error: z.never().optional(),
});

/** Failed/unverified reads of the returned candidates never become a successful empty import. */
@injectable()
export class EsiAnsiblexClient implements AnsiblexSource {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async find(characterId: CharacterId, accessToken: string): Promise<readonly AnsiblexStructure[]> {
    const signal = AbortSignal.timeout(ESI_ANSIBLEX_TIMEOUT_MS);
    const get = async (path: string, authenticated = false): Promise<unknown> => {
      const response = await this.fetchFn(ESI_BASE + path, {
        headers: {
          Accept: "application/json",
          ...(authenticated ? { Authorization: `Bearer ${accessToken}` } : {}),
          "X-Compatibility-Date": COMPATIBILITY_DATE,
          "User-Agent": ESI_USER_AGENT,
        },
        redirect: "error",
        signal,
      });
      if (response.status !== 200) throw new Error("ESI request failed");
      return response.json();
    };

    try {
      const query = `categories=structure&search=${encodeURIComponent(" » ")}`;
      const search = searchSchema.parse(
        await get(`/characters/${String(characterId)}/search?${query}`, true),
      );
      const ids = [...new Set(search.structure ?? [])];
      const result: AnsiblexStructure[] = [];
      for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
        const details = await Promise.all(
          ids.slice(offset, offset + BATCH_SIZE).map(async (structureId) => {
            const structure = structureSchema.parse(
              await get(`/universe/structures/${String(structureId)}`, true),
            );
            if (structure.structure_id !== undefined && structure.structure_id !== structureId)
              throw new Error("ESI structure ID did not match the candidate");
            if (structure.type_id !== ANSIBLEX_TYPE) return null;
            return { systemId: structure.solar_system_id, name: structure.name };
          }),
        );
        for (const detail of details) if (detail !== null) result.push(detail);
      }
      if (result.length === 0) return [];
      const pilot = affiliationSchema.parse(await get(`/characters/${String(characterId)}`));
      if (pilot.alliance_id == null) return [];

      // Cradle of War checks the departure system, before opposite directions are merged.
      const sovereignty = sovereigntySchema.parse(await get("/sovereignty/map"));
      const holders = new Map(sovereignty.map((entry) => [entry.system_id, entry.alliance_id]));
      if (holders.size !== sovereignty.length) throw new Error("Duplicate sovereignty entry");
      return result.filter(({ systemId }) => holders.get(systemId) === pilot.alliance_id);
    } catch {
      throw new Error("Ansiblex data unavailable");
    }
  }
}
