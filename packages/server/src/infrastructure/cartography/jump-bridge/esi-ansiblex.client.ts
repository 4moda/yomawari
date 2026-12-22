import { z } from "zod";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN,
  AnsiblexSourceError,
  type AnsiblexSource,
  type AnsiblexSovereigntySource,
  type AnsiblexStage,
  type AnsiblexStructure,
} from "../../../application/cartography/ansiblex-source.port";
import { inject } from "../../../di/inject";
import { injectable } from "../../../di/injectable";
import { ESI_COMPATIBILITY_DATE, ESI_ORIGIN, ESI_USER_AGENT } from "../../esi/esi-defaults.client";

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
// Only the requested category is valid. ESI can omit categories with no matches.
const searchSchema = z.strictObject({ structure: z.array(id).max(MAX_CANDIDATES).optional() });
const structureSchema = z.object({
  type_id: id,
  name: z.string().trim().min(1),
  solar_system_id: id,
  structure_id: id.optional(),
  error: z.never().optional(),
});

class HttpError extends Error {
  constructor(readonly status: number) {
    super("ESI request failed");
  }
}

/** Failed/unverified reads of the returned candidates never become a successful empty import. */
@injectable()
export class EsiAnsiblexClient implements AnsiblexSource {
  constructor(
    @inject(ANSIBLEX_SOVEREIGNTY_SOURCE_TOKEN)
    private readonly sovereignty: AnsiblexSovereigntySource,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  async find(characterId: CharacterId, accessToken: string): Promise<readonly AnsiblexStructure[]> {
    const signal = AbortSignal.timeout(ESI_ANSIBLEX_TIMEOUT_MS);
    let stage: AnsiblexStage = "search";
    const get = async (path: string, authenticated = false): Promise<unknown> => {
      const response = await this.fetchFn(ESI_ORIGIN + path, {
        headers: {
          Accept: "application/json",
          ...(authenticated ? { Authorization: `Bearer ${accessToken}` } : {}),
          "X-Compatibility-Date": ESI_COMPATIBILITY_DATE,
          "User-Agent": ESI_USER_AGENT,
        },
        redirect: "error",
        signal,
      });
      if (response.status !== 200) throw new HttpError(response.status);
      return response.json();
    };

    try {
      const query = `categories=structure&search=${encodeURIComponent(" » ")}`;
      const search = searchSchema.parse(
        await get(`/characters/${String(characterId)}/search?${query}`, true),
      );
      stage = "structure";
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
      stage = "affiliation";
      const pilot = affiliationSchema.parse(await get(`/characters/${String(characterId)}`));
      if (pilot.alliance_id == null) return [];

      // Cradle of War checks the departure system, before opposite directions are merged.
      stage = "sovereignty";
      const sovereignty = await beforeAbort(this.sovereignty.fetchSovereigntyMap(), signal);
      const holders = new Map(sovereignty.map((entry) => [entry.systemId, entry.allianceId]));
      if (holders.size === 0 || holders.size !== sovereignty.length)
        throw new Error("Empty or duplicate sovereignty");
      return result.filter(({ systemId }) => holders.get(systemId) === pilot.alliance_id);
    } catch (error) {
      throw new AnsiblexSourceError(stage, reasonOf(error));
    }
  }
}

/** The sovereignty source has its own timeout, which must not outlast this call's shared deadline. */
function beforeAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => {
        reject(new DOMException("Deadline passed", "TimeoutError"));
      });
    }),
  ]);
}

/** A short code for the log. The message may hold a URL with an ID, so it is never used. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  if ("status" in error && typeof error.status === "number") return `http_${String(error.status)}`;
  if (error.name === "TimeoutError") return "timeout";
  if (error instanceof z.ZodError || error instanceof SyntaxError) return "invalid_response";
  // fetch() rejects with a TypeError when it cannot connect.
  return error instanceof TypeError ? "network" : "unverified";
}
