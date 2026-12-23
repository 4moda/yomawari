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
import { loadViewerStanding } from "./system-kills.client";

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

export class DiplomacyApiClient implements DiplomacyApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async sovereignty(): Promise<ApiResult<SovereigntyRelationsResponse>> {
    try {
      const [response, session] = await Promise.all([
        this.fetchFn(SOVEREIGNTY_FILE_PATH),
        this.fetchFn("/api/v1/sessions/current"),
      ]);
      if (!response.ok || !session.ok) return { kind: "error", code: "unavailable" };
      const holders = sovereignty.parse(await response.json()).sovereignties;
      const viewer = await loadViewerStanding(this.fetchFn, session);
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
      const response = await this.fetchFn(SOVEREIGNTY_FILE_PATH);
      if (!response.ok) return { kind: "error", code: "unavailable" };
      const holder = sovereignty
        .parse(await response.json())
        .sovereignties.find((item) => item.systemId === systemId);
      if (holder?.allianceId == null) return { kind: "ok", value: { holder: null } };
      const allianceResponse = await this.fetchFn(
        `/api/v1/alliances?id=${String(holder.allianceId)}`,
      );
      if (!allianceResponse.ok) return { kind: "error", code: "unavailable" };
      const alliance = alliances
        .parse(await allianceResponse.json())
        .alliances.find((item) => item.id === holder.allianceId);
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
}
