import { z } from "zod";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  AnsiblexSource,
  AnsiblexStructure,
} from "../../../application/cartography/ansiblex-source.port";
import { injectable } from "../../../di/injectable";

const ESI_BASE = "https://esi.evetech.net";
const COMPATIBILITY_DATE = "2026-11-19";
const ANSIBLEX_TYPE = 35841;
const BATCH_SIZE = 4;
const MAX_CANDIDATES = 1_000;
const id = z.number().int().positive();
const searchSchema = z.object({ structure: z.array(id).max(MAX_CANDIDATES).optional() });
const typeSchema = z.object({ type_id: id });
const structureSchema = z.object({ name: z.string().min(1), solar_system_id: id });

/** A failed or incomplete upstream read never becomes an empty successful import. */
@injectable()
export class EsiAnsiblexClient implements AnsiblexSource {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async find(characterId: CharacterId, accessToken: string): Promise<readonly AnsiblexStructure[]> {
    const signal = AbortSignal.timeout(20_000);
    const get = async (path: string): Promise<unknown> => {
      const response = await this.fetchFn(ESI_BASE + path, {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
          "X-Compatibility-Date": COMPATIBILITY_DATE,
          "User-Agent": "yomawari",
        },
        redirect: "error",
        signal,
      });
      if (!response.ok) throw new Error("ESI request failed");
      return response.json();
    };

    try {
      const query = `categories=structure&search=${encodeURIComponent(" » ")}`;
      const search = searchSchema.parse(
        await get(`/characters/${String(characterId)}/search?${query}`),
      );
      const ids = [...new Set(search.structure ?? [])];
      const result: AnsiblexStructure[] = [];
      for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
        const details = await Promise.all(
          ids.slice(offset, offset + BATCH_SIZE).map(async (structureId) => {
            const item = await get(`/universe/structures/${String(structureId)}`);
            if (typeSchema.parse(item).type_id !== ANSIBLEX_TYPE) return null;
            const structure = structureSchema.parse(item);
            return { systemId: structure.solar_system_id, name: structure.name };
          }),
        );
        for (const detail of details) if (detail !== null) result.push(detail);
      }
      return result;
    } catch {
      throw new Error("Ansiblex data unavailable");
    }
  }
}
