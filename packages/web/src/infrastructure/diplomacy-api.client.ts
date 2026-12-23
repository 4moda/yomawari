import { resolveRelation } from "@yomawari/shared/domain/diplomacy/standing-resolver.service";
import {
  SOVEREIGNTY_FILE_PATH,
  SOVEREIGNTY_FORMAT_VERSION,
  type SovereigntyFile,
  type SovereigntyHolderResponse,
  type SovereigntyRelationsResponse,
} from "@yomawari/shared/diplomacy";
import { z } from "zod";
import type { DiplomacyApi } from "../application/diplomacy-api.port";
import type { ApiResult } from "../application/api-result.port";
import { DATA_FILE_KEEP_MS, keepAnswer } from "./kept-answer.client";
import { type LocalStandingClient, NEUTRAL_STANDING } from "./local-standing.client";

// The server has the same schema in sovereignty-file.loader.ts; keep the two in step.
const sovereignty: z.ZodType<SovereigntyFile> = z.object({
  formatVersion: z.literal(SOVEREIGNTY_FORMAT_VERSION),
  sovereignties: z.array(
    z.object({
      systemId: z.number().int(),
      allianceId: z.number().int().nullable(),
      corporationId: z.number().int().nullable(),
      factionId: z.number().int().nullable(),
    }),
  ),
});
const alliances = z.object({
  alliances: z.array(z.object({ id: z.number().int(), name: z.string(), ticker: z.string() })),
});

type Alliance = z.infer<typeof alliances>["alliances"][number];

export class DiplomacyApiClient implements DiplomacyApi {
  private readonly holders = keepAnswer(async () => {
    const response = await this.fetchFn(SOVEREIGNTY_FILE_PATH);
    if (!response.ok) throw new Error("Sovereignty is unavailable.");
    return sovereignty.parse(await response.json()).sovereignties;
  }, DATA_FILE_KEEP_MS);
  /** Kept until the page is loaded again: a name or ticker hardly ever changes. */
  private readonly alliances = new Map<number, Alliance>();

  readonly subscribeToStanding: LocalStandingClient["subscribe"];
  readonly getStandingRevision: LocalStandingClient["getRevision"];

  /** The standing is the tab's shared one, so opening the dock does not read the contacts again. */
  constructor(
    private readonly standings: Pick<LocalStandingClient, "read" | "subscribe" | "getRevision">,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    this.subscribeToStanding = standings.subscribe;
    this.getStandingRevision = standings.getRevision;
  }

  async sovereignty(characterId: number | null): Promise<ApiResult<SovereigntyRelationsResponse>> {
    try {
      const holders = await this.holders();
      const viewer =
        (characterId === null ? null : this.standings.read(characterId)) ?? NEUTRAL_STANDING;
      return {
        kind: "ok",
        value: {
          systems: holders.map((holder) => ({
            systemId: holder.systemId,
            relation: resolveRelation(viewer.affiliation, viewer.lists, holder),
          })),
          personalized: viewer.personalized,
        },
      };
    } catch {
      return { kind: "error", code: "unavailable" };
    }
  }

  async holder(systemId: number): Promise<ApiResult<SovereigntyHolderResponse>> {
    try {
      const holder = (await this.holders()).find((item) => item.systemId === systemId);
      if (holder?.allianceId == null) return { kind: "ok", value: { holder: null } };
      const alliance = await this.alliance(holder.allianceId);
      return {
        kind: "ok",
        value: {
          holder:
            alliance === undefined
              ? null
              : { allianceId: alliance.id, name: alliance.name, ticker: alliance.ticker },
        },
      };
    } catch {
      return { kind: "error", code: "unavailable" };
    }
  }

  private async alliance(id: number): Promise<Alliance | undefined> {
    const known = this.alliances.get(id);
    if (known !== undefined) return known;
    const response = await this.fetchFn(`/api/v1/alliances?id=${String(id)}`);
    if (!response.ok) throw new Error("The alliance is unavailable.");
    const found = alliances
      .parse(await response.json())
      .alliances.find((alliance) => alliance.id === id);
    if (found !== undefined) this.alliances.set(id, found);
    return found;
  }
}
