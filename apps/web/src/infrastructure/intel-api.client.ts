import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  INTEL_MINUTES_PARAM,
  INTEL_REPORTS_PATH,
  type IntelReportDto,
  type IntelReportsResponse,
} from "@yomawari/shared/intel";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { z } from "zod";
import type { IntelApi } from "../application/intel-api.port";
import type { ApiResult } from "../application/map-api.port";

const id = z.number().int().positive();

const reportSchema: z.ZodType<IntelReportDto> = z.object({
  systemId: id,
  gateSystemId: id.nullable(),
  reportedAt: z.iso.datetime(),
  status: z.enum(["sighting", "notVisible", "clear"]),
  pilots: z.array(
    z.object({
      characterId: id,
      name: z.string(),
      corporationId: id.nullable(),
      corporationName: z.string().nullable(),
      allianceId: id.nullable(),
      allianceName: z.string().nullable(),
      ticker: z.string().nullable(),
      friendly: z.boolean(),
    }),
  ),
  ships: z.array(
    z.object({
      shipTypeId: id,
      shipGroupId: id.nullable(),
      shipName: z.string().nullable(),
      count: id,
    }),
  ),
  count: z.number().int().min(0).nullable(),
  notes: z.array(z.enum(["gate", "camp", "bubble", "cyno", "ess", "spike", "docked", "dscan"])),
});

// The type annotation fails the build if the schema and the shared type drift apart.
const responseSchema: z.ZodType<IntelReportsResponse> = z.object({
  reports: z.array(reportSchema),
  personalized: z.boolean(),
  observedAt: z.iso.datetime(),
});

/** How long the poll waits: a request that hangs would stop the polling. */
const TIMEOUT_MS = 10_000;

/** The intel API over HTTP, on the same origin (the session cookie goes with it). */
export class IntelApiClient implements IntelApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async reports(minutes: ReportMinutes): Promise<ApiResult<IntelReportsResponse>> {
    const query = new URLSearchParams({ [INTEL_MINUTES_PARAM]: String(minutes) });
    try {
      const response = await this.fetchFn(`${INTEL_REPORTS_PATH}?${query.toString()}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = responseSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
